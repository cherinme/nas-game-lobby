package com.nasgamelobby.app

import android.annotation.SuppressLint
import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity

class GameWebViewActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_URL = "extra_url"
        const val EXTRA_IS_LOCAL_HOST = "extra_is_local_host"
        const val EXTRA_LAN_URL = "extra_lan_url"
    }

    private lateinit var webView: WebView
    private lateinit var topBar: LinearLayout
    private lateinit var txtModeBadge: TextView
    private lateinit var btnBackLauncher: Button
    private lateinit var btnReload: Button
    private lateinit var errorOverlay: LinearLayout
    private lateinit var txtErrorDetail: TextView
    private lateinit var btnRetry: Button
    private lateinit var btnReturnFromError: Button

    private var targetUrl: String = ""
    private var lastBackPressAt = 0L

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_webview)

        targetUrl = intent.getStringExtra(EXTRA_URL) ?: "http://127.0.0.1:3000"
        val isLocalHost = intent.getBooleanExtra(EXTRA_IS_LOCAL_HOST, false)
        val lanUrl = intent.getStringExtra(EXTRA_LAN_URL) ?: targetUrl

        webView = findViewById(R.id.gameWebView)
        topBar = findViewById(R.id.webviewTopBar)
        txtModeBadge = findViewById(R.id.txtModeBadge)
        btnBackLauncher = findViewById(R.id.btnBackLauncher)
        btnReload = findViewById(R.id.btnReload)
        errorOverlay = findViewById(R.id.errorOverlay)
        txtErrorDetail = findViewById(R.id.txtErrorDetail)
        btnRetry = findViewById(R.id.btnRetry)
        btnReturnFromError = findViewById(R.id.btnReturnFromError)

        txtModeBadge.text = if (isLocalHost) {
            "📡 本机服务端 · 好友连 $lanUrl"
        } else {
            "🌐 客户端 · $targetUrl"
        }

        btnBackLauncher.setOnClickListener { finish() }
        btnReload.setOnClickListener {
            errorOverlay.visibility = View.GONE
            webView.reload()
        }
        btnRetry.setOnClickListener {
            errorOverlay.visibility = View.GONE
            webView.loadUrl(targetUrl)
        }
        btnReturnFromError.setOnClickListener { finish() }

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, true)
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            userAgentString = "$userAgentString NASGameLobbyAPK/1.0"
        }

        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    errorOverlay.visibility = View.VISIBLE
                    txtErrorDetail.text = "无法连接到 $targetUrl\n请检查 NAS / 好友手机服务端是否在线，或切换回模式面板。"
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                CookieManager.getInstance().flush()
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                    return
                }
                val now = System.currentTimeMillis()
                if (now - lastBackPressAt < 1800L) {
                    finish()
                } else {
                    lastBackPressAt = now
                    Toast.makeText(this@GameWebViewActivity, "再按一次返回切换服务端/客户端模式", Toast.LENGTH_SHORT).show()
                }
            }
        })

        webView.loadUrl(targetUrl)
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }
}
