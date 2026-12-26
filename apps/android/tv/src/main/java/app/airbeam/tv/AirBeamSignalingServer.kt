package app.airbeam.tv

import org.java_websocket.WebSocket
import org.java_websocket.handshake.ClientHandshake
import org.java_websocket.server.WebSocketServer
import java.net.InetSocketAddress

/**
 * Embedded LAN WebSocket signaling hub running directly on the Android TV / Google TV.
 * Relays pairing and WebRTC messages between connected sender devices and the TV receiver UI.
 */
class AirBeamSignalingServer(port: Int) : WebSocketServer(InetSocketAddress("0.0.0.0", port)) {
    override fun onOpen(conn: WebSocket, handshake: ClientHandshake) {
        // Ready for JSON signaling relay
    }

    override fun onClose(conn: WebSocket, code: Int, reason: String, remote: Boolean) {
        // Cleanup handled by WebRTC/session layer
    }

    override fun onMessage(conn: WebSocket, message: String) {
        synchronized(connections) {
            for (client in connections) {
                if (client != conn && client.isOpen) {
                    client.send(message)
                }
            }
        }
    }

    override fun onError(conn: WebSocket?, ex: Exception) {
        // Keep server alive on transient client socket errors
    }

    override fun onStart() {
        isReuseAddr = true
    }
}
