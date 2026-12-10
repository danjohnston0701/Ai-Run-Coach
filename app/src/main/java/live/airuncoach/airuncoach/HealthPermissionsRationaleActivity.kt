package live.airuncoach.airuncoach

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/**
 * Health Connect requires an app to explain how it uses health data: its permission screen and
 * Settings › Health Connect open this, and it shows our privacy policy (which covers the one-off
 * run import) in the browser.
 */
class HealthPermissionsRationaleActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://airuncoach.live/privacy")))
        } catch (_: Exception) { }
        finish()
    }
}
