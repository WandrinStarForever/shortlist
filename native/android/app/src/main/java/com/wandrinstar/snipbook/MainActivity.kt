package com.wandrinstar.snipbook

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(HealthBridgePlugin::class.java)
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        handleShare(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleShare(intent)
    }

    // A link shared from another app (YouTube, Facebook, ...) opens the app's
    // "Save a video" sheet, the same way the installed web app does.
    private fun handleShare(intent: Intent?) {
        if (intent?.action != Intent.ACTION_SEND) return
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
        val title = intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: ""
        val url = "$APP_URL?text=${Uri.encode(text)}&title=${Uri.encode(title)}#library"
        bridge?.webView?.post { bridge.webView.loadUrl(url) }
    }

    companion object {
        const val APP_URL = "https://wandrinstarforever.github.io/shortlist/"
    }
}
