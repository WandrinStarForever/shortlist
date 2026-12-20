package com.wandrinstar.snipbook

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/** Health Connect opens this to show why Snipbook asks for health permissions. */
class PrivacyPolicyActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(MainActivity.APP_URL + "privacy.html")))
        finish()
    }
}
