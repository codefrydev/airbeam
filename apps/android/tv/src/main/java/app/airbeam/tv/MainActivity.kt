package app.airbeam.tv

import android.annotation.SuppressLint
import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import java.net.Inet4Address
import java.net.NetworkInterface

class MainActivity : AppCompatActivity() {
    private val signalingPort = 8765
    private var server: AirBeamSignalingServer? = null
    private var beacon: AirBeamDiscoveryBeacon? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var nsdManager: NsdManager? = null
    private var registrationListener: NsdManager.RegistrationListener? = null
    private lateinit var webView: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        try {
            val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            multicastLock = wifi.createMulticastLock("airbeam_discovery").apply {
                setReferenceCounted(true)
                acquire()
            }
        } catch (_: Exception) {
            // Optional on devices without Wi-Fi multicast lock support
        }

        server = AirBeamSignalingServer(signalingPort).also {
            it.isReuseAddr = true
            it.start()
        }
        val tvDisplayName = Build.MODEL.ifBlank { "AirBeam TV" }
        beacon = AirBeamDiscoveryBeacon(
            deviceName = tvDisplayName,
            signalingPort = signalingPort
        ).also { it.start() }
        registerMdnsService()

        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            allowFileAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        }
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = WebViewClient()
        webView.addJavascriptInterface(NativeBridge(), "AirBeamNative")

        val localIp = findLocalIp()
        webView.loadUrl("file:///android_asset/web/index.html?host=$localIp#/tv")
    }

    private fun registerMdnsService() {
        try {
            nsdManager = getSystemService(Context.NSD_SERVICE) as NsdManager
            val info = NsdServiceInfo().apply {
                serviceName = Build.MODEL.ifBlank { "AirBeam TV" }
                serviceType = "_airbeam._tcp."
                port = signalingPort
            }
            registrationListener = object : NsdManager.RegistrationListener {
                override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {}
                override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
                override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {}
                override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
            }
            nsdManager?.registerService(info, NsdManager.PROTOCOL_DNS_SD, registrationListener)
        } catch (_: Exception) {
            // Optional discovery failure should never crash the TV receiver
        }
    }

    private fun findLocalIp(): String {
        try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return "127.0.0.1"
            for (iface in interfaces) {
                if (!iface.isUp || iface.isLoopback) continue
                for (addr in iface.inetAddresses) {
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        return addr.hostAddress ?: continue
                    }
                }
            }
        } catch (_: Exception) {
            // Fall through
        }
        return try {
            val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            @Suppress("DEPRECATION")
            val ipInt = wifi.connectionInfo.ipAddress
            "${ipInt and 0xff}.${ipInt shr 8 and 0xff}.${ipInt shr 16 and 0xff}.${ipInt shr 24 and 0xff}"
        } catch (_: Exception) {
            "127.0.0.1"
        }
    }

    inner class NativeBridge {
        @JavascriptInterface
        fun getLocalIp(): String = findLocalIp()

        @JavascriptInterface
        fun getDeviceName(): String = Build.MODEL.ifBlank { "AirBeam TV" }

        @JavascriptInterface
        fun getSignalingPort(): Int = signalingPort
    }

    override fun onDestroy() {
        try {
            registrationListener?.let { nsdManager?.unregisterService(it) }
            beacon?.stop()
            server?.stop(500)
            if (multicastLock?.isHeld == true) {
                multicastLock?.release()
            }
        } catch (_: Exception) {
            // Ignore shutdown errors
        }
        super.onDestroy()
    }
}
