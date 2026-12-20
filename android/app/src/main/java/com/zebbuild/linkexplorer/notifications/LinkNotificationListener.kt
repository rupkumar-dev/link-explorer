package com.zebbuild.linkexplorer.notifications

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.zebbuild.linkexplorer.transports.LinkExplorerService

class LinkNotificationListener : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        sbn ?: return
        if (sbn.packageName == packageName) return
        val notif = sbn.notification ?: return
        if ((notif.flags and Notification.FLAG_ONGOING_EVENT) != 0) return

        val extras = notif.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString()?.trim().orEmpty()
        if (title.isEmpty() && text.isEmpty()) return

        val appName = runCatching {
            val info = packageManager.getApplicationInfo(sbn.packageName, 0)
            packageManager.getApplicationLabel(info).toString()
        }.getOrElse { sbn.packageName }

        val otpCode = extractOtpCode(title, text)
        LinkExplorerService.dispatchNotification(
            appName = appName,
            title = title,
            text = text,
            otpCode = otpCode,
            timestamp = sbn.postTime
        )
    }

    companion object {
        private val OTP_CONTEXT = Regex(
            """\b(otp|code|passcode|verification|verify|pin|one[- ]?time|login|auth|security|confirm|secret|cvv|2fa|token)\b""",
            RegexOption.IGNORE_CASE
        )
        private val DIGITS = Regex("""(?<!\d)(\d{4,8})(?!\d)""")
        private val AMOUNT_PREFIX = Regex("""(?:rs\.?|inr|usd|\$|€|£|pkr|₹)\s*$""", RegexOption.IGNORE_CASE)

        fun extractOtpCode(title: String, text: String): String? {
            val combined = "$title $text".trim()
            if (combined.isEmpty() || !OTP_CONTEXT.containsMatchIn(combined)) return null
            val matches = DIGITS.findAll(combined).toList()
            for (m in matches) {
                val code = m.groupValues[1]
                val prefix = combined.substring(maxOf(0, m.range.first - 8), m.range.first)
                if (AMOUNT_PREFIX.containsMatchIn(prefix)) continue
                if (code.length == 4 && code.matches(Regex("20[2-3]\\d")) && matches.size > 1) continue
                return code
            }
            return null
        }
    }
}
