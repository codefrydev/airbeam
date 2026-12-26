package app.airbeam.mobile

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

data class DiscoveredTv(
    val host: String,
    val name: String,
    val model: String? = null,
    val port: Int = 8765,
    val hasAirBeam: Boolean = false,
    val hasCast: Boolean = false,
    val source: String = ""
)

/**
 * Hotspot-safe multi-layer TV auto-discovery for Android Mobile:
 * 1. Android NSD (mDNS) for `_googlecast._tcp.` and `_airbeam._tcp.`
 * 2. Single-shot AirBeam UDP beacon probe on port 8766
 * 3. Gentle rate-limited subnet probe on ports 8008 (Google Cast) & 8765 (AirBeam TV)
 */
class TvDiscovery(private val context: Context) {

    fun discoverJson(timeoutMs: Long = 2200L): String {
        val found = ConcurrentHashMap<String, DiscoveredTv>()
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val lock = try {
            wifi?.createMulticastLock("airbeam_mobile_scan")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {
            null
        }

        val nsd = context.getSystemService(Context.NSD_SERVICE) as? NsdManager
        val listeners = mutableListOf<NsdManager.DiscoveryListener>()

        try {
            val localIp = findLocalIpv4()
            // Layer 1: Native Android NSD (mDNS) for Google Cast & AirBeam TV
            if (nsd != null) {
                for (serviceType in listOf("_googlecast._tcp.", "_airbeam._tcp.")) {
                    val isAirBeam = serviceType.contains("airbeam")
                    val listener = object : NsdManager.DiscoveryListener {
                        override fun onDiscoveryStarted(regType: String) {}
                        override fun onServiceFound(service: NsdServiceInfo) {
                            try {
                                @Suppress("DEPRECATION")
                                nsd.resolveService(service, object : NsdManager.ResolveListener {
                                    override fun onResolveFailed(info: NsdServiceInfo, err: Int) {}
                                    override fun onServiceResolved(info: NsdServiceInfo) {
                                        @Suppress("DEPRECATION")
                                        val host = info.host?.hostAddress ?: return
                                        val fn = info.attributes?.get("fn")?.let { String(it, Charsets.UTF_8) }
                                        val md = info.attributes?.get("md")?.let { String(it, Charsets.UTF_8) }
                                        val displayName = fn?.takeIf { it.isNotBlank() }
                                            ?: info.serviceName?.takeIf { it.isNotBlank() }
                                            ?: if (isAirBeam) "AirBeam TV" else "Google TV"
                                        merge(
                                            found,
                                            DiscoveredTv(
                                                host = host,
                                                name = displayName,
                                                model = md?.takeIf { it.isNotBlank() },
                                                port = if (isAirBeam) info.port.takeIf { it > 0 } ?: 8765 else 8009,
                                                hasAirBeam = isAirBeam,
                                                hasCast = !isAirBeam,
                                                source = if (isAirBeam) "mdns-airbeam" else "mdns-cast"
                                            )
                                        )
                                    }
                                })
                            } catch (_: Exception) {
                            }
                        }

                        override fun onServiceLost(service: NsdServiceInfo) {}
                        override fun onDiscoveryStopped(serviceType: String) {}
                        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
                        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
                    }
                    try {
                        nsd.discoverServices(serviceType, NsdManager.PROTOCOL_DNS_SD, listener)
                        listeners.add(listener)
                    } catch (_: Exception) {
                    }
                }
            }

            // Layer 2: Single-shot AirBeam UDP broadcast probe (port 8766)
            val udpThread = Thread {
                probeAirBeamUdp(found, localIp, 900L)
            }.apply {
                isDaemon = true
                start()
            }

            // Wait briefly for mDNS + UDP
            Thread.sleep(minOf(timeoutMs, 1100L))
            udpThread.join(300L)

            // Layer 3: If NSD/UDP found nothing (common on phone hotspots!), gently probe local /24 on 8008 & 8765
            if (found.isEmpty() && localIp != null) {
                gentleSubnetProbe(found, localIp)
            }
        } catch (_: Exception) {
        } finally {
            for (l in listeners) {
                try {
                    nsd?.stopServiceDiscovery(l)
                } catch (_: Exception) {
                }
            }
            try {
                if (lock?.isHeld == true) lock.release()
            } catch (_: Exception) {
            }
        }

        val sorted = found.values.sortedWith(
            compareBy<DiscoveredTv> {
                when {
                    it.hasAirBeam -> 0
                    it.hasCast -> 1
                    else -> 2
                }
            }.thenBy { it.name }
        )

        val arr = JSONArray()
        for (tv in sorted) {
            arr.put(
                JSONObject().apply {
                    put("host", tv.host)
                    put("name", tv.name)
                    put("model", tv.model ?: JSONObject.NULL)
                    put("port", tv.port)
                    put("hasAirBeam", tv.hasAirBeam)
                    put("hasCast", tv.hasCast)
                    put("platform", if (tv.hasAirBeam) "android-tv" else "google-tv")
                    put("source", tv.source)
                }
            )
        }
        return arr.toString()
    }

    private fun merge(map: ConcurrentHashMap<String, DiscoveredTv>, incoming: DiscoveredTv) {
        map.compute(incoming.host) { _, existing ->
            if (existing == null) {
                incoming
            } else {
                val existingGeneric = existing.name.startsWith("Google TV (") || existing.name.startsWith("AirBeam TV (")
                val incomingGeneric = incoming.name.startsWith("Google TV (") || incoming.name.startsWith("AirBeam TV (")
                DiscoveredTv(
                    host = existing.host,
                    name = if (existingGeneric && !incomingGeneric) incoming.name else existing.name,
                    model = existing.model ?: incoming.model,
                    port = if (incoming.hasAirBeam) incoming.port else existing.port,
                    hasAirBeam = existing.hasAirBeam || incoming.hasAirBeam,
                    hasCast = existing.hasCast || incoming.hasCast,
                    source = "${existing.source},${incoming.source}"
                )
            }
        }
    }

    private fun probeAirBeamUdp(found: ConcurrentHashMap<String, DiscoveredTv>, localIp: String?, budgetMs: Long) {
        var sock: DatagramSocket? = null
        try {
            sock = DatagramSocket().apply {
                broadcast = true
                soTimeout = 200
            }
            val targets = mutableSetOf<InetAddress>(InetAddress.getByName("255.255.255.255"))
            if (localIp != null) {
                val prefix = localIp.substringBeforeLast(".")
                targets.add(InetAddress.getByName("$prefix.255"))
            }
            val probe = "AIRBEAM_DISCOVER".toByteArray(Charsets.UTF_8)
            for (addr in targets) {
                try {
                    sock.send(DatagramPacket(probe, probe.size, addr, 8766))
                } catch (_: Exception) {
                }
            }
            val end = System.currentTimeMillis() + budgetMs
            val buf = ByteArray(1536)
            while (System.currentTimeMillis() < end) {
                try {
                    val pkt = DatagramPacket(buf, buf.size)
                    sock.receive(pkt)
                    val text = String(pkt.data, 0, pkt.length, Charsets.UTF_8)
                    val json = JSONObject(text)
                    if (json.optString("type") == "airbeam_beacon") {
                        val host = pkt.address.hostAddress ?: continue
                        merge(
                            found,
                            DiscoveredTv(
                                host = host,
                                name = json.optString("name", "AirBeam TV"),
                                port = json.optInt("port", 8765),
                                hasAirBeam = true,
                                hasCast = false,
                                source = "airbeam-udp"
                            )
                        )
                    }
                } catch (_: Exception) {
                }
            }
        } catch (_: Exception) {
        } finally {
            try {
                sock?.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun gentleSubnetProbe(found: ConcurrentHashMap<String, DiscoveredTv>, localIp: String) {
        val prefix = localIp.substringBeforeLast(".")
        val pool = Executors.newFixedThreadPool(10)
        for (i in 1..254) {
            val host = "$prefix.$i"
            if (host == localIp) continue
            pool.execute {
                val hasAb = isPortOpen(host, 8765, 180)
                val hasCast = isPortOpen(host, 8008, 180)
                if (!hasAb && !hasCast) return@execute

                var name = if (hasAb) "AirBeam TV ($i)" else "Google TV ($i)"
                var model: String? = null
                if (hasCast) {
                    val meta = fetchCastMetadata(host)
                    if (meta.first != null) name = meta.first!!
                    model = meta.second
                }
                merge(
                    found,
                    DiscoveredTv(
                        host = host,
                        name = name,
                        model = model,
                        port = if (hasAb) 8765 else 8009,
                        hasAirBeam = hasAb,
                        hasCast = hasCast,
                        source = "subnet-tcp"
                    )
                )
            }
        }
        pool.shutdown()
        try {
            pool.awaitTermination(5, TimeUnit.SECONDS)
        } catch (_: Exception) {
        }
    }

    private fun isPortOpen(host: String, port: Int, timeoutMs: Int): Boolean {
        return try {
            Socket().use { s ->
                s.connect(InetSocketAddress(host, port), timeoutMs)
                true
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun fetchCastMetadata(host: String): Pair<String?, String?> {
        var name: String? = null
        var model: String? = null
        try {
            val body = httpGet("http://$host:8008/setup/eureka_info?params=name,device_info")
            if (body != null) {
                val json = JSONObject(body)
                name = json.optString("name").takeIf { it.isNotBlank() }
                model = json.optString("model_name").takeIf { it.isNotBlank() }
                    ?: json.optJSONObject("device_info")?.optString("model_name")?.takeIf { it.isNotBlank() }
            }
        } catch (_: Exception) {
        }
        if (name == null || model == null) {
            try {
                val xml = httpGet("http://$host:8008/ssdp/device-desc.xml")
                if (xml != null) {
                    if (name == null) name = extractTag(xml, "friendlyName")
                    if (model == null) model = extractTag(xml, "modelName") ?: extractTag(xml, "manufacturer")
                }
            } catch (_: Exception) {
            }
        }
        return Pair(name, model)
    }

    private fun httpGet(urlStr: String): String? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                connectTimeout = 500
                readTimeout = 500
                requestMethod = "GET"
            }
            if (conn.responseCode in 200..299) {
                BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            } else null
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun extractTag(xml: String, tag: String): String? {
        val open = "<$tag>"
        val close = "</$tag>"
        val start = xml.indexOf(open)
        if (start < 0) return null
        val end = xml.indexOf(close, start + open.length)
        if (end < 0) return null
        return xml.substring(start + open.length, end).trim().takeIf { it.isNotEmpty() }
    }

    fun findLocalIpv4(): String? {
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces() ?: return null
            for (iface in ifaces) {
                if (!iface.isUp || iface.isLoopback) continue
                for (addr in iface.inetAddresses) {
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (ip.startsWith("192.168.") || ip.startsWith("10.") || ip.startsWith("172.")) {
                            return ip
                        }
                    }
                }
            }
        } catch (_: Exception) {
        }
        return null
    }
}
