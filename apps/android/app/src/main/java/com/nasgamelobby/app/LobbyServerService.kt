package com.nasgamelobby.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.Process
import androidx.core.app.NotificationCompat
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

class LobbyServerService : Service() {

    companion object {
        const val EXTRA_PORT = "extra_port"
        const val EXTRA_PASSCODE = "extra_passcode"
        const val EXTRA_ADMIN_PASSCODE = "extra_admin_passcode"
        const val EXTRA_HOST = "extra_host"

        private const val CHANNEL_ID = "nas_game_lobby_host"
        private const val NOTIFICATION_ID = 1001
    }

    private val started = AtomicBoolean(false)
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val port = intent?.getIntExtra(EXTRA_PORT, 3000) ?: 3000
        val passcode = intent?.getStringExtra(EXTRA_PASSCODE) ?: ""
        val adminPasscode = intent?.getStringExtra(EXTRA_ADMIN_PASSCODE) ?: "admin"
        val host = intent?.getStringExtra(EXTRA_HOST) ?: "0.0.0.0"

        ensureNotificationChannel()
        val notification = buildNotification(port, host)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        if (started.compareAndSet(false, true)) {
            acquireWakeLock()
            Thread {
                try {
                    val projectDir = AssetExtractor.ensureExtracted(applicationContext)
                    val bundleFile = File(projectDir, "server-bundle.cjs")
                    val webDistDir = File(projectDir, "web-dist")
                    val dataDir = File(filesDir, "lobby-data")
                    dataDir.mkdirs()

                    NodeBridge.startNodeWithArguments(
                        arrayOf(
                            "node",
                            bundleFile.absolutePath,
                            port.toString(),
                            dataDir.absolutePath,
                            webDistDir.absolutePath,
                            passcode,
                            adminPasscode,
                            host
                        )
                    )
                } catch (_: Throwable) {
                    stopSelf()
                }
            }.apply {
                name = "EmbeddedNodeServer"
                isDaemon = false
                start()
            }
        }

        return START_NOT_STICKY
    }

    override fun onDestroy() {
        releaseWakeLock()
        super.onDestroy()
        // Dedicated :gameserver process exits cleanly so next start gets a fresh V8 runtime
        Thread {
            try {
                Thread.sleep(120)
            } catch (_: InterruptedException) {
            }
            Process.killProcess(Process.myPid())
        }.start()
    }

    private fun acquireWakeLock() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NASGameLobby::HostServer").apply {
                setReferenceCounted(false)
                acquire(6 * 60 * 60 * 1000L)
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            val channel = NotificationChannel(
                CHANNEL_ID,
                "游戏大厅本机服务端",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "保持手机作为独立游戏服务端在后台稳定运行"
            }
            mgr.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(port: Int, host: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val lanIps = NetworkUtils.getLanIpv4Addresses()
        val contentText = if (host == "127.0.0.1") {
            "仅本机离线模式运行中（端口 $port）"
        } else if (lanIps.isNotEmpty()) {
            "局域网好友可访问 http://${lanIps.first()}:$port"
        } else {
            "独立服务端运行中（端口 $port），连 Wi-Fi 或开热点即可联机"
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("NAS 游戏大厅 · 手机服务端运行中")
            .setContentText(contentText)
            .setOngoing(true)
            .setContentIntent(pi)
            .build()
    }
}
