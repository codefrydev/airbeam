package app.airbeam.mobile

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

/**
 * Pure Kotlin Google Cast (CastV2) TLS/Protobuf client for Android Mobile.
 * Launches the built-in Default Media Receiver (CC1AD845) with zero APK needed on the TV!
 */
class AndroidCastClient {
    private val nsConnection = "urn:x-cast:com.google.cast.tp.connection"
    private val nsHeartbeat = "urn:x-cast:com.google.cast.tp.heartbeat"
    private val nsReceiver = "urn:x-cast:com.google.cast.receiver"
    private val nsMedia = "urn:x-cast:com.google.cast.media"
    private val defaultAppId = "CC1AD845"

    private val running = AtomicBoolean(false)
    private var socket: SSLSocket? = null
    private var activeSessionId: String? = null
    private var worker: Thread? = null

    fun startCast(
        host: String,
        port: Int,
        contentUrl: String,
        contentType: String,
        title: String,
        isLive: Boolean
    ): Result<String> {
        stopCast()
        return try {
            val tm = arrayOf<TrustManager>(object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<X509Certificate>?, authType: String?) {}
                override fun checkServerTrusted(chain: Array<X509Certificate>?, authType: String?) {}
                override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            })
            val sslCtx = SSLContext.getInstance("TLS").apply { init(null, tm, SecureRandom()) }
            val sslSocket = sslCtx.socketFactory.createSocket() as SSLSocket
            sslSocket.connect(InetSocketAddress(host, port), 4000)
            sslSocket.soTimeout = 8000
            sslSocket.startHandshake()
            socket = sslSocket

            val out = sslSocket.outputStream
            val inp = DataInputStream(sslSocket.inputStream)

            writeMsg(out, "receiver-0", nsConnection, """{"type":"CONNECT"}""")
            writeMsg(out, "receiver-0", nsReceiver, """{"type":"LAUNCH","appId":"$defaultAppId","requestId":1}""")

            var transportId: String? = null
            var sessionId: String? = null
            val deadline = System.currentTimeMillis() + 18_000L

            while (System.currentTimeMillis() < deadline) {
                val msg = try {
                    readMsg(inp)
                } catch (_: Exception) {
                    writeMsg(out, "receiver-0", nsHeartbeat, """{"type":"PING"}""")
                    continue
                }
                if (msg.first == nsHeartbeat && msg.second.contains("PING")) {
                    writeMsg(out, "receiver-0", nsHeartbeat, """{"type":"PONG"}""")
                    continue
                }
                if (msg.first == nsReceiver && msg.second.contains("RECEIVER_STATUS")) {
                    val apps = JSONObject(msg.second)
                        .optJSONObject("status")
                        ?.optJSONArray("applications") ?: continue
                    for (i in 0 until apps.length()) {
                        val app = apps.getJSONObject(i)
                        if (app.optString("appId") == defaultAppId) {
                            transportId = app.optString("transportId")
                            sessionId = app.optString("sessionId")
                            break
                        }
                    }
                    if (!transportId.isNullOrBlank()) break
                }
            }

            val tid = transportId ?: return Result.failure(Exception("TV did not launch Cast receiver in time."))
            activeSessionId = sessionId

            Thread.sleep(250)
            writeMsg(out, tid, nsConnection, """{"type":"CONNECT"}""")
            Thread.sleep(100)

            val loadPayload = JSONObject().apply {
                put("type", "LOAD")
                put("requestId", 2)
                put("autoplay", true)
                put("currentTime", 0)
                put(
                    "media",
                    JSONObject().apply {
                        put("contentId", contentUrl)
                        put("streamType", if (isLive) "LIVE" else "BUFFERED")
                        put("contentType", contentType)
                        put(
                            "metadata",
                            JSONObject().apply {
                                put("metadataType", 0)
                                put("title", title)
                            }
                        )
                    }
                )
            }
            writeMsg(out, tid, nsMedia, loadPayload.toString())

            running.set(true)
            worker = Thread {
                try {
                    sslSocket.soTimeout = 4500
                    while (running.get()) {
                        try {
                            val msg = readMsg(inp)
                            if (msg.first == nsHeartbeat && msg.second.contains("PING")) {
                                synchronized(out) { writeMsg(out, "receiver-0", nsHeartbeat, """{"type":"PONG"}""") }
                            }
                        } catch (_: Exception) {
                            synchronized(out) { writeMsg(out, "receiver-0", nsHeartbeat, """{"type":"PING"}""") }
                        }
                    }
                } catch (_: Exception) {
                }
            }.apply {
                isDaemon = true
                start()
            }

            Result.success(sessionId ?: "ok")
        } catch (e: Exception) {
            stopCast()
            Result.failure(e)
        }
    }

    fun stopCast() {
        running.set(false)
        try {
            val sid = activeSessionId
            val out = socket?.outputStream
            if (!sid.isNullOrBlank() && out != null) {
                synchronized(out) {
                    writeMsg(out, "receiver-0", nsReceiver, """{"type":"STOP","sessionId":"$sid","requestId":3}""")
                }
            }
        } catch (_: Exception) {
        }
        try {
            socket?.close()
        } catch (_: Exception) {
        }
        socket = null
        activeSessionId = null
        worker?.interrupt()
        worker = null
    }

    private fun writeMsg(out: OutputStream, dest: String, ns: String, payload: String) {
        val body = ByteArrayOutputStream()
        writeVarint(body, (1 shl 3) or 0)
        writeVarint(body, 0)
        writeString(body, 2, "sender-0")
        writeString(body, 3, dest)
        writeString(body, 4, ns)
        writeVarint(body, (5 shl 3) or 0)
        writeVarint(body, 0)
        writeString(body, 6, payload)
        val bytes = body.toByteArray()
        val len = bytes.size
        out.write(byteArrayOf((len ushr 24).toByte(), (len ushr 16).toByte(), (len ushr 8).toByte(), len.toByte()))
        out.write(bytes)
        out.flush()
    }

    private fun readMsg(inp: DataInputStream): Pair<String, String> {
        val len = inp.readInt()
        if (len <= 0 || len > 1024 * 1024) throw Exception("Invalid Cast frame size: $len")
        val buf = ByteArray(len)
        inp.readFully(buf)
        var pos = 0
        var ns = ""
        var payload = ""
        while (pos < buf.size) {
            val tagPair = readVarint(buf, pos)
            val tag = tagPair.first
            pos = tagPair.second
            val field = tag ushr 3
            val wire = tag and 7
            when (wire) {
                0 -> pos = readVarint(buf, pos).second
                2 -> {
                    val lenPair = readVarint(buf, pos)
                    val slen = lenPair.first
                    pos = lenPair.second
                    val text = String(buf, pos, slen, Charsets.UTF_8)
                    pos += slen
                    if (field == 4) ns = text
                    if (field == 6) payload = text
                }
                else -> break
            }
        }
        return Pair(ns, payload)
    }

    private fun writeString(out: ByteArrayOutputStream, fieldNum: Int, value: String) {
        val b = value.toByteArray(Charsets.UTF_8)
        writeVarint(out, (fieldNum shl 3) or 2)
        writeVarint(out, b.size)
        out.write(b)
    }

    private fun writeVarint(out: ByteArrayOutputStream, value: Int) {
        var v = value
        while (true) {
            if ((v and 0x7F.inv()) == 0) {
                out.write(v)
                return
            }
            out.write((v and 0x7F) or 0x80)
            v = v ushr 7
        }
    }

    private fun readVarint(buf: ByteArray, start: Int): Pair<Int, Int> {
        var pos = start
        var result = 0
        var shift = 0
        while (pos < buf.size && shift < 35) {
            val b = buf[pos++].toInt() and 0xFF
            result = result or ((b and 0x7F) shl shift)
            if ((b and 0x80) == 0) return Pair(result, pos)
            shift += 7
        }
        return Pair(result, pos)
    }
}
