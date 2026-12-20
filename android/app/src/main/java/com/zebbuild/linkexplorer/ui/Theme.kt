package com.zebbuild.linkexplorer.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

data class LinkPalette(
    val bgBase: Color,
    val bgSurface: Color,
    val bgElevated: Color,
    val bgHover: Color,
    val border: Color,
    val accent: Color,
    val accentSoft: Color,
    val success: Color,
    val warning: Color,
    val danger: Color,
    val textPrimary: Color,
    val textSecondary: Color
)

val DarkLinkPalette = LinkPalette(
    bgBase = Color(0xFF0F1419),
    bgSurface = Color(0xFF161D26),
    bgElevated = Color(0xFF1E2733),
    bgHover = Color(0xFF263242),
    border = Color(0xFF2B3748),
    accent = Color(0xFF3B82F6),
    accentSoft = Color(0xFF1E3A5F),
    success = Color(0xFF10B981),
    warning = Color(0xFFF59E0B),
    danger = Color(0xFFEF4444),
    textPrimary = Color(0xFFF1F5F9),
    textSecondary = Color(0xFF94A3B8)
)

val LightLinkPalette = LinkPalette(
    bgBase = Color(0xFFF3F6FA),
    bgSurface = Color(0xFFFFFFFF),
    bgElevated = Color(0xFFF8FAFC),
    bgHover = Color(0xFFE2E8F0),
    border = Color(0xFFCBD5E1),
    accent = Color(0xFF2563EB),
    accentSoft = Color(0xFFDBEAFE),
    success = Color(0xFF059669),
    warning = Color(0xFFD97706),
    danger = Color(0xFFDC2626),
    textPrimary = Color(0xFF0F172A),
    textSecondary = Color(0xFF475569)
)

@Composable
fun LinkExplorerTheme(darkTheme: Boolean, content: @Composable (LinkPalette) -> Unit) {
    val palette = if (darkTheme) DarkLinkPalette else LightLinkPalette
    val colors = if (darkTheme) {
        darkColorScheme(
            primary = palette.accent,
            background = palette.bgBase,
            surface = palette.bgSurface,
            surfaceVariant = palette.bgElevated,
            onBackground = palette.textPrimary,
            onSurface = palette.textPrimary,
            outline = palette.border,
            error = palette.danger
        )
    } else {
        lightColorScheme(
            primary = palette.accent,
            background = palette.bgBase,
            surface = palette.bgSurface,
            surfaceVariant = palette.bgElevated,
            onBackground = palette.textPrimary,
            onSurface = palette.textPrimary,
            outline = palette.border,
            error = palette.danger
        )
    }
    MaterialTheme(colorScheme = colors) {
        content(palette)
    }
}
