package com.nasgamelobby.app

import android.content.Context
import android.content.res.AssetManager
import java.io.File
import java.io.FileOutputStream

object AssetExtractor {
    private const val ASSET_ROOT = "nodejs-project"
    private const val VERSION_MARKER = ".asset-version"

    fun ensureExtracted(context: Context): File {
        val targetDir = File(context.filesDir, ASSET_ROOT)
        val versionStamp = getAppVersionStamp(context)
        val markerFile = File(targetDir, VERSION_MARKER)

        if (markerFile.exists() && markerFile.readText().trim() == versionStamp && File(targetDir, "server-bundle.cjs").exists()) {
            return targetDir
        }

        if (targetDir.exists()) {
            targetDir.deleteRecursively()
        }
        targetDir.mkdirs()

        copyAssetFolder(context.assets, ASSET_ROOT, targetDir)
        markerFile.writeText(versionStamp)
        return targetDir
    }

    private fun getAppVersionStamp(context: Context): String {
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        return "${info.versionName}-${info.lastUpdateTime}"
    }

    private fun copyAssetFolder(assets: AssetManager, assetPath: String, destDir: File) {
        val children = assets.list(assetPath) ?: return
        if (children.isEmpty()) {
            copyAssetFile(assets, assetPath, destDir)
            return
        }
        destDir.mkdirs()
        for (child in children) {
            val childAssetPath = "$assetPath/$child"
            val grandChildren = assets.list(childAssetPath)
            val childDest = File(destDir, child)
            if (grandChildren != null && grandChildren.isNotEmpty()) {
                copyAssetFolder(assets, childAssetPath, childDest)
            } else {
                copyAssetFile(assets, childAssetPath, childDest)
            }
        }
    }

    private fun copyAssetFile(assets: AssetManager, assetPath: String, destFile: File) {
        destFile.parentFile?.mkdirs()
        assets.open(assetPath).use { input ->
            FileOutputStream(destFile).use { output ->
                input.copyTo(output, bufferSize = 32 * 1024)
            }
        }
    }
}
