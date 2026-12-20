package app.snipset

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(HealthBridgePlugin::class.java)
        super.onCreate(savedInstanceState)
        // Light app background, so the phone's status and navigation icons are drawn dark.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        keepContentInsideSystemBars()
        handleBackGesture()
        handleShare(intent)
    }

    // Android draws the app under the status bar and gesture bar. Pad the content so the
    // app's header (settings gear) and tab bar sit between them, and above the keyboard.
    private fun keepContentInsideSystemBars() {
        window.decorView.setBackgroundColor(Color.parseColor("#F6F4EF"))
        val content = findViewById<View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }
    }

    // Back gesture: first close an open sheet or go back a screen inside the app;
    // only leave the app from the Home screen.
    private fun handleBackGesture() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val webView = bridge?.webView
                if (webView == null) { leave(); return }
                webView.evaluateJavascript("(window.snipsetBack ? window.snipsetBack() : false)") { result ->
                    if (result != "true") {
                        if (webView.canGoBack()) webView.goBack() else leave()
                    }
                }
            }
            private fun leave() {
                isEnabled = false
                onBackPressedDispatcher.onBackPressed()
                isEnabled = true
            }
        })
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
        const val APP_URL = "https://snipset.app/"
    }
}
