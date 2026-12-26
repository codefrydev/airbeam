package app.airbeam.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var discovery: TvDiscovery
    private val castClient = AndroidCastClient()
    private val ioPool = Executors.newCachedThreadPool()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        discovery = TvDiscovery(this)
        requestMediaPermissionsIfNeeded()

        // Serve bundled Vite ES-module assets over https://appassets.androidplatform.net
        // instead of file:// — fixes Chromium CORS white-screen block on <script type="module">.
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
        }
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = true
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                request.grant(request.resources)
            }

            override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
                Log.d("AirBeamWeb", "${consoleMessage.messageLevel()}: ${consoleMessage.message()}")
                return true
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }
        }

        webView.addJavascriptInterface(MobileBridge(), "AirBeamMobile")

        val sharedText = if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            intent.getStringExtra(Intent.EXTRA_TEXT)
        } else null

        val url = if (!sharedText.isNullOrBlank()) {
            "https://appassets.androidplatform.net/assets/web/index.html#/send?shared=${URLEncoder.encode(sharedText, "UTF-8")}"
        } else {
            "https://appassets.androidplatform.net/assets/web/index.html#/send"
        }
        webView.loadUrl(url)
    }

    inner class MobileBridge {
        @JavascriptInterface
        fun getLocalIp(): String = discovery.findLocalIpv4() ?: "127.0.0.1"

        @JavascriptInterface
        fun startDiscovery() {
            ioPool.execute {
                val json = discovery.discoverJson(2200L)
                runOnUiThread {
                    val escaped = JSONObject.quote(json)
                    webView.evaluateJavascript("window.onAirBeamTvsFound && window.onAirBeamTvsFound(JSON.parse($escaped));", null)
                }
            }
        }

        @JavascriptInterface
        fun castUrl(host: String, url: String, contentType: String, title: String) {
            ioPool.execute {
                val res = castClient.startCast(host, 8009, url, contentType, title, false)
                runOnUiThread {
                    val payload = JSONObject().apply {
                        put("ok", res.isSuccess)
                        put("error", res.exceptionOrNull()?.message ?: JSONObject.NULL)
                    }.toString()
                    val escaped = JSONObject.quote(payload)
                    webView.evaluateJavascript("window.onAirBeamCastResult && window.onAirBeamCastResult(JSON.parse($escaped));", null)
                }
            }
        }

        @JavascriptInterface
        fun stopCast() {
            ioPool.execute { castClient.stopCast() }
        }
    }

    private fun requestMediaPermissionsIfNeeded() {
        val needed = listOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
            .filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
        if (needed.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), 101)
        }
    }

    override fun onDestroy() {
        ioPool.execute { castClient.stopCast() }
        ioPool.shutdownNow()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }
}
