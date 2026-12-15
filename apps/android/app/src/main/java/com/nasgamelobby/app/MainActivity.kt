package com.nasgamelobby.app

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    companion object {
        private const val PREFS_NAME = "ngl_android_prefs"
        private const val KEY_SAVED_SERVERS = "saved_servers"
        private const val KEY_LAST_URL = "last_url"
        private const val KEY_HOST_PORT = "host_port"
        private const val KEY_HOST_PASSCODE = "host_passcode"
        private const val KEY_HOST_ADMIN = "host_admin"
    }

    private val ioPool = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    private lateinit var tabHostBtn: Button
    private lateinit var tabClientBtn: Button
    private lateinit var panelHost: LinearLayout
    private lateinit var panelClient: LinearLayout

    // Host UI
    private lateinit var editHostPort: EditText
    private lateinit var editHostPasscode: EditText
    private lateinit var editHostAdmin: EditText
    private lateinit var checkLoopbackOnly: CheckBox
    private lateinit var btnStartStopHost: Button
    private lateinit var hostRunningCard: LinearLayout
    private lateinit var txtHostStatus: TextView
    private lateinit var txtHostUrls: TextView
    private lateinit var imgHostQr: ImageView
    private lateinit var btnCopyHostUrl: Button
    private lateinit var btnEnterLocalHost: Button

    // Client UI
    private lateinit var editServerUrl: EditText
    private lateinit var btnConnectClient: Button
    private lateinit var btnScanQr: Button
    private lateinit var savedServersContainer: LinearLayout
    private lateinit var btnOfflineQuickPlay: Button

    private var hostRunning = false
    private var activeHostPort = 3000
    private var primaryLanUrl = ""

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* optional permission on Android 13+ */ }

    private val qrScannerLauncher = registerForActivityResult(ScanContract()) { result ->
        val raw = result.contents?.trim()
        if (!raw.isNullOrEmpty()) {
            if (raw.startsWith("http://") || raw.startsWith("https://")) {
                editServerUrl.setText(raw)
                openGameWebView(raw, isLocalHost = false)
            } else {
                Toast.makeText(this, "二维码不是有效的游戏大厅地址：$raw", Toast.LENGTH_LONG).show()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        bindViews()
        loadPrefs()
        setupListeners()
        requestNotificationPermissionIfNeeded()
        renderSavedServers()
    }

    override fun onResume() {
        super.onResume()
        refreshHostStatus()
    }

    override fun onDestroy() {
        super.onDestroy()
        ioPool.shutdownNow()
    }

    private fun bindViews() {
        tabHostBtn = findViewById(R.id.tabHostBtn)
        tabClientBtn = findViewById(R.id.tabClientBtn)
        panelHost = findViewById(R.id.panelHost)
        panelClient = findViewById(R.id.panelClient)

        editHostPort = findViewById(R.id.editHostPort)
        editHostPasscode = findViewById(R.id.editHostPasscode)
        editHostAdmin = findViewById(R.id.editHostAdmin)
        checkLoopbackOnly = findViewById(R.id.checkLoopbackOnly)
        btnStartStopHost = findViewById(R.id.btnStartStopHost)
        hostRunningCard = findViewById(R.id.hostRunningCard)
        txtHostStatus = findViewById(R.id.txtHostStatus)
        txtHostUrls = findViewById(R.id.txtHostUrls)
        imgHostQr = findViewById(R.id.imgHostQr)
        btnCopyHostUrl = findViewById(R.id.btnCopyHostUrl)
        btnEnterLocalHost = findViewById(R.id.btnEnterLocalHost)

        editServerUrl = findViewById(R.id.editServerUrl)
        btnConnectClient = findViewById(R.id.btnConnectClient)
        btnScanQr = findViewById(R.id.btnScanQr)
        savedServersContainer = findViewById(R.id.savedServersContainer)
        btnOfflineQuickPlay = findViewById(R.id.btnOfflineQuickPlay)
    }

    private fun loadPrefs() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        activeHostPort = prefs.getInt(KEY_HOST_PORT, 3000)
        editHostPort.setText(activeHostPort.toString())
        editHostPasscode.setText(prefs.getString(KEY_HOST_PASSCODE, "") ?: "")
        editHostAdmin.setText(prefs.getString(KEY_HOST_ADMIN, "admin") ?: "admin")
        editServerUrl.setText(prefs.getString(KEY_LAST_URL, "") ?: "")
    }

    private fun setupListeners() {
        tabClientBtn.setOnClickListener { switchTab(isHostTab = false) }
        tabHostBtn.setOnClickListener { switchTab(isHostTab = true) }

        btnStartStopHost.setOnClickListener {
            if (hostRunning) {
                stopEmbeddedServer()
            } else {
                startEmbeddedServer(loopbackOverride = null, autoOpenWhenReady = false)
            }
        }

        btnCopyHostUrl.setOnClickListener {
            if (primaryLanUrl.isNotEmpty()) {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("Lobby URL", primaryLanUrl))
                Toast.makeText(this, "已复制：$primaryLanUrl", Toast.LENGTH_SHORT).show()
            }
        }

        btnEnterLocalHost.setOnClickListener {
            openGameWebView("http://127.0.0.1:$activeHostPort", isLocalHost = true)
        }

        btnConnectClient.setOnClickListener {
            val normalized = normalizeUrl(editServerUrl.text.toString())
            if (normalized == null) {
                Toast.makeText(this, "请输入正确的 NAS 域名或局域网地址，例如 https://game.example.com", Toast.LENGTH_LONG).show()
                return@setOnClickListener
            }
            saveRecentServer(normalized)
            openGameWebView(normalized, isLocalHost = false)
        }

        btnScanQr.setOnClickListener {
            val opts = ScanOptions().apply {
                setPrompt("扫描 NAS 房间二维码或另一台手机的服务端二维码")
                setBeepEnabled(true)
                setOrientationLocked(true)
            }
            qrScannerLauncher.launch(opts)
        }

        btnOfflineQuickPlay.setOnClickListener {
            if (hostRunning) {
                openGameWebView("http://127.0.0.1:$activeHostPort", isLocalHost = true)
            } else {
                Toast.makeText(this, "正在启动本机离线引擎（全部 18 款含单机与 AI 均可离线玩）...", Toast.LENGTH_SHORT).show()
                startEmbeddedServer(loopbackOverride = true, autoOpenWhenReady = true)
            }
        }

        switchTab(isHostTab = false)
    }

    private fun switchTab(isHostTab: Boolean) {
        panelHost.visibility = if (isHostTab) View.VISIBLE else View.GONE
        panelClient.visibility = if (isHostTab) View.GONE else View.VISIBLE
        tabHostBtn.setBackgroundResource(if (isHostTab) R.drawable.bg_button_primary else R.drawable.bg_button_secondary)
        tabClientBtn.setBackgroundResource(if (!isHostTab) R.drawable.bg_button_primary else R.drawable.bg_button_secondary)
    }

    private fun startEmbeddedServer(loopbackOverride: Boolean?, autoOpenWhenReady: Boolean) {
        val port = editHostPort.text.toString().trim().toIntOrNull()?.takeIf { it in 1024..65535 } ?: 3000
        val passcode = editHostPasscode.text.toString().trim()
        val adminPass = editHostAdmin.text.toString().trim()
        val loopbackOnly = loopbackOverride ?: checkLoopbackOnly.isChecked
        val host = if (loopbackOnly) "127.0.0.1" else "0.0.0.0"

        activeHostPort = port
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putInt(KEY_HOST_PORT, port)
            .putString(KEY_HOST_PASSCODE, passcode)
            .putString(KEY_HOST_ADMIN, adminPass)
            .apply()

        btnStartStopHost.isEnabled = false
        btnStartStopHost.text = "正在启动手机服务端..."

        val svcIntent = Intent(this, LobbyServerService::class.java).apply {
            putExtra(LobbyServerService.EXTRA_PORT, port)
            putExtra(LobbyServerService.EXTRA_PASSCODE, passcode)
            putExtra(LobbyServerService.EXTRA_ADMIN_PASSCODE, adminPass)
            putExtra(LobbyServerService.EXTRA_HOST, host)
        }
        ContextCompat.startForegroundService(this, svcIntent)

        // Poll local health endpoint until Node.js server is ready
        ioPool.execute {
            var readyInfo: JSONObject? = null
            for (attempt in 0 until 40) {
                try {
                    Thread.sleep(250)
                    readyInfo = fetchLocalServerInfo(port)
                    if (readyInfo != null) break
                } catch (_: Exception) {
                }
            }
            mainHandler.post {
                btnStartStopHost.isEnabled = true
                if (readyInfo != null) {
                    applyHostRunningState(port, readyInfo)
                    if (autoOpenWhenReady) {
                        openGameWebView("http://127.0.0.1:$port", isLocalHost = true)
                    }
                } else {
                    hostRunning = false
                    updateHostButtons()
                    Toast.makeText(this, "服务端启动超时，请检查端口 $port 是否被占用后重试", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun stopEmbeddedServer() {
        stopService(Intent(this, LobbyServerService::class.java))
        hostRunning = false
        hostRunningCard.visibility = View.GONE
        updateHostButtons()
        Toast.makeText(this, "手机独立服务端已停止", Toast.LENGTH_SHORT).show()
    }

    private fun refreshHostStatus() {
        val port = activeHostPort
        ioPool.execute {
            val info = fetchLocalServerInfo(port)
            mainHandler.post {
                if (info != null) {
                    applyHostRunningState(port, info)
                } else {
                    hostRunning = false
                    hostRunningCard.visibility = View.GONE
                    updateHostButtons()
                }
            }
        }
    }

    private fun applyHostRunningState(port: Int, info: JSONObject) {
        hostRunning = true
        hostRunningCard.visibility = View.VISIBLE
        updateHostButtons()

        val onlineCount = info.optInt("onlineCount", 0)
        val roomCount = info.optInt("activeRoomCount", 0)
        val passcodeRequired = info.optBoolean("passcodeRequired", false)
        val lanIps = NetworkUtils.getLanIpv4Addresses()

        txtHostStatus.text = "运行中 · 端口 $port · 在线 $onlineCount 人 · 房间 $roomCount 个" +
            if (passcodeRequired) " · 已开启暗号" else " · 免密直连"

        val urls = if (lanIps.isNotEmpty()) {
            lanIps.map { "http://$it:$port" }
        } else {
            listOf("http://127.0.0.1:$port")
        }
        primaryLanUrl = urls.first()
        txtHostUrls.text = if (lanIps.isNotEmpty()) {
            "局域网 / 热点访问地址（iPhone / 安卓网页 / APK 均可直连）：\n" + urls.joinToString("\n")
        } else {
            "当前未连接 Wi-Fi 或未开热点，仅本机可用：\nhttp://127.0.0.1:$port\n开启手机热点或连 Wi-Fi 后刷新即可生成局域网二维码"
        }

        val qrBmp = NetworkUtils.generateQrBitmap(primaryLanUrl, 480)
        if (qrBmp != null) {
            imgHostQr.setImageBitmap(qrBmp)
            imgHostQr.visibility = View.VISIBLE
        }
    }

    private fun updateHostButtons() {
        if (hostRunning) {
            btnStartStopHost.text = "停止本机服务端"
            btnStartStopHost.setBackgroundResource(R.drawable.bg_button_danger)
        } else {
            btnStartStopHost.text = "启动手机独立游戏服务端"
            btnStartStopHost.setBackgroundResource(R.drawable.bg_button_primary)
        }
    }

    private fun fetchLocalServerInfo(port: Int): JSONObject? {
        return try {
            val conn = URL("http://127.0.0.1:$port/api/server/info").openConnection() as HttpURLConnection
            conn.connectTimeout = 800
            conn.readTimeout = 800
            conn.requestMethod = "GET"
            if (conn.responseCode == 200) {
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                JSONObject(body)
            } else null
        } catch (_: Exception) {
            null
        }
    }

    private fun normalizeUrl(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        val withScheme = if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            trimmed
        } else if (trimmed.matches(Regex("^\\d+\\.\\d+\\.\\d+\\.\\d+(:\\d+)?(/.*)?$"))) {
            "http://$trimmed"
        } else {
            "https://$trimmed"
        }
        return try {
            val parsed = URL(withScheme)
            if (parsed.host.isNullOrBlank()) null else withScheme.trimEnd('/')
        } catch (_: Exception) {
            null
        }
    }

    private fun saveRecentServer(url: String) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_SAVED_SERVERS, "[]"))
        } catch (_: Exception) {
            JSONArray()
        }
        val list = mutableListOf<String>()
        list.add(url)
        for (i in 0 until arr.length()) {
            val item = arr.optString(i)
            if (item.isNotBlank() && item != url) list.add(item)
        }
        val trimmed = JSONArray(list.take(6))
        prefs.edit()
            .putString(KEY_LAST_URL, url)
            .putString(KEY_SAVED_SERVERS, trimmed.toString())
            .apply()
        renderSavedServers()
    }

    private fun removeRecentServer(url: String) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_SAVED_SERVERS, "[]"))
        } catch (_: Exception) {
            JSONArray()
        }
        val kept = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val item = arr.optString(i)
            if (item.isNotBlank() && item != url) kept.add(item)
        }
        prefs.edit().putString(KEY_SAVED_SERVERS, JSONArray(kept).toString()).apply()
        renderSavedServers()
    }

    private fun renderSavedServers() {
        savedServersContainer.removeAllViews()
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val arr = try {
            JSONArray(prefs.getString(KEY_SAVED_SERVERS, "[]"))
        } catch (_: Exception) {
            JSONArray()
        }
        if (arr.length() == 0) {
            val hint = TextView(this).apply {
                text = "暂无历史记录：输入你的 NAS 域名（如 https://game.example.com）或扫描好友手机二维码即可自动记住"
                setTextColor(0xFF64748B.toInt())
                textSize = 12f
            }
            savedServersContainer.addView(hint)
            return
        }
        for (i in 0 until arr.length()) {
            val url = arr.optString(i)
            if (url.isBlank()) continue
            val row = Button(this).apply {
                text = "🔗 $url"
                isAllCaps = false
                setTextColor(0xFFE2E8F0.toInt())
                textSize = 13f
                setBackgroundResource(R.drawable.bg_button_secondary)
                setPadding(28, 18, 28, 18)
                val lp = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
                lp.bottomMargin = 14
                layoutParams = lp
                setOnClickListener {
                    editServerUrl.setText(url)
                    openGameWebView(url, isLocalHost = false)
                }
                setOnLongClickListener {
                    removeRecentServer(url)
                    Toast.makeText(this@MainActivity, "已删除历史地址", Toast.LENGTH_SHORT).show()
                    true
                }
            }
            savedServersContainer.addView(row)
        }
    }

    private fun openGameWebView(url: String, isLocalHost: Boolean) {
        val intent = Intent(this, GameWebViewActivity::class.java).apply {
            putExtra(GameWebViewActivity.EXTRA_URL, url)
            putExtra(GameWebViewActivity.EXTRA_IS_LOCAL_HOST, isLocalHost)
            putExtra(GameWebViewActivity.EXTRA_LAN_URL, if (isLocalHost) primaryLanUrl else url)
        }
        startActivity(intent)
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }
}
