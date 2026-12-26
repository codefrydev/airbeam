package app.airbeam.tv

import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Lightweight UDP discovery beacon + probe responder on port 8766.
 * Allows Windows, macOS, Linux, and mobile senders to automatically discover
 * this Android TV / Google TV on the same Wi-Fi network without mDNS quirks.
 */
class AirBeamDiscoveryBeacon(
    private val deviceName: String,
    private val signalingPort: Int = 8765,
    private val discoveryPort: Int = 8766,
    private val version: String = "1.0.0"
) {
    private val running = AtomicBoolean(false)
    private var listenerThread: Thread? = null
    private var broadcastThread: Thread? = null
    private var socket: DatagramSocket? = null

    private fun buildPayload(): ByteArray {
        val json = JSONObject().apply {
            put("type", "airbeam_beacon")
            put("id", "tv_${deviceName.hashCode().toUInt()}")
            put("name", deviceName)
            put("platform", "android-tv")
            put("role", "receiver")
            put("port", signalingPort)
            put("version", version)
        }
        return json.toString().toByteArray(Charsets.UTF_8)
    }

    fun start() {
        if (!running.compareAndSet(false, true)) return

        try {
            socket = DatagramSocket(discoveryPort).apply {
                broadcast = true
                reuseAddress = true
                soTimeout = 1000
            }
        } catch (_: Exception) {
            running.set(false)
            return
        }

        // Reply immediately whenever a sender broadcasts AIRBEAM_DISCOVER
        listenerThread = Thread {
            val buf = ByteArray(1024)
            while (running.get()) {
                try {
                    val pkt = DatagramPacket(buf, buf.size)
                    socket?.receive(pkt)
                    val msg = String(pkt.data, 0, pkt.length, Charsets.UTF_8).trim()
                    if (msg.startsWith("AIRBEAM_DISCOVER")) {
                        val reply = buildPayload()
                        val resp = DatagramPacket(reply, reply.size, pkt.address, pkt.port)
                        socket?.send(resp)
                    }
                } catch (_: Exception) {
                    // Timeout or transient network error — keep listening
                }
            }
        }.apply {
            isDaemon = true
            start()
        }

        // Also send a gentle periodic announcement every 2.5s to both global & subnet broadcast
        broadcastThread = Thread {
            val targets = mutableSetOf<InetAddress>(InetAddress.getByName("255.255.255.255"))
            try {
                val ifaces = java.net.NetworkInterface.getNetworkInterfaces()
                while (ifaces != null && ifaces.hasMoreElements()) {
                    val iface = ifaces.nextElement()
                    if (!iface.isUp || iface.isLoopback) continue
                    for (ia in iface.interfaceAddresses) {
                        ia.broadcast?.let { targets.add(it) }
                    }
                }
            } catch (_: Exception) {
            }
            while (running.get()) {
                try {
                    val payload = buildPayload()
                    for (addr in targets) {
                        val pkt = DatagramPacket(payload, payload.size, addr, discoveryPort)
                        socket?.send(pkt)
                    }
                } catch (_: Exception) {
                    // Ignore transient Wi-Fi error
                }
                try {
                    Thread.sleep(2500)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }.apply {
            isDaemon = true
            start()
        }
    }

    fun stop() {
        if (!running.compareAndSet(true, false)) return
        try {
            socket?.close()
        } catch (_: Exception) {
        }
        listenerThread?.interrupt()
        broadcastThread?.interrupt()
        socket = null
    }
}
