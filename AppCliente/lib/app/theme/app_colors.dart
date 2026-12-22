import 'package:flutter/material.dart';

abstract final class AppColors {
  // ── Primary (Verde operativo) ─────────────────────────────────────────────
  static const Color primary = Color(0xFF00C853);
  static const Color primaryDim = Color(0xFF00963D);
  /// El verde de marca cuando es LETRA sobre fondo claro (precios, «Agregar»).
  /// #00C853 sobre blanco da 2,24:1 y la norma pide 4,5; este da 5,48. Sobre
  /// fondo oscuro el de marca sí se lee (8,37), así que se usa
  /// `context.primaryTextColor`, que elige uno u otro.
  static const Color primaryTexto = Color(0xFF007A33);
  static const Color primaryLight = Color(0xFF5EFF82);
  static const Color primaryContainer = Color(0xFFE8F5E9);

  // ── Vitrina: ofertas y promociones ────────────────────────────────────────
  // Rojo para el porcentaje de descuento porque es el código que la gente ya
  // reconoce del comercio; el ámbar de la promoción de la tienda es distinto a
  // propósito, para que no se confundan dos cosas que no son lo mismo (una
  // rebaja de un producto y un descuento por comprar más).
  static const Color descuento = Color(0xFFE53935);
  static const Color descuentoTexto = Color(0xFFFFFFFF);
  static const Color promoFondo = Color(0xFFFFF8E1);
  static const Color promoBorde = Color(0xFFFFE082);
  static const Color promoTexto = Color(0xFF8D6E00);

  // ── Secondary (Azul institucional) ───────────────────────────────────────
  static const Color secondary = Color(0xFF1565C0);
  static const Color secondaryDark = Color(0xFF003C8F);
  static const Color secondaryLight = Color(0xFF5E92F3);
  static const Color secondaryContainer = Color(0xFFE3F2FD);

  // ── Estados del conductor ─────────────────────────────────────────────────
  static const Color online = Color(0xFF00C853);
  static const Color offline = Color(0xFFE53935);
  static const Color waiting = Color(0xFFFF9800);

  // ── Superficies modo claro ────────────────────────────────────────────────
  static const Color backgroundLight = Color(0xFFF8F9FA);
  static const Color surfaceLight = Color(0xFFFFFFFF);
  static const Color surfaceVariantLight = Color(0xFFF0F2F5);
  static const Color outlineLight = Color(0xFFDDE1E7);
  static const Color cardLight = Color(0xFFFFFFFF);

  // ── Superficies modo oscuro ───────────────────────────────────────────────
  static const Color backgroundDark = Color(0xFF0F1117);
  static const Color surfaceDark = Color(0xFF1A1D27);
  static const Color surfaceVariantDark = Color(0xFF252836);
  static const Color outlineDark = Color(0xFF2E3347);
  static const Color cardDark = Color(0xFF1A1D27);

  // ── Texto ─────────────────────────────────────────────────────────────────
  static const Color textPrimary = Color(0xFF111827);
  static const Color textSecondary = Color(0xFF6B7280);
  static const Color textTertiary = Color(0xFF9CA3AF);
  static const Color textOnPrimary = Color(0xFFFFFFFF);
  static const Color textOnDark = Color(0xFFE2E8F0);
  static const Color textSecondaryDark = Color(0xFF94A3B8);

  // ── Semánticos ────────────────────────────────────────────────────────────
  static const Color success = Color(0xFF00C853);
  static const Color successContainer = Color(0xFFDCFCE7);
  static const Color error = Color(0xFFDC2626);
  static const Color errorContainer = Color(0xFFFEE2E2);
  static const Color warning = Color(0xFFF59E0B);
  static const Color warningContainer = Color(0xFFFEF3C7);
  static const Color info = Color(0xFF3B82F6);
  static const Color infoContainer = Color(0xFFDBEAFE);
  /// El azul de `info` como LETRA sobre fondo claro. `info` da 3,7:1 contra
  /// blanco —vale para un número grande, no para una etiqueta de 11 px—; este
  /// da 6,7:1. Mismo motivo que `primaryTexto`.
  static const Color infoTexto = Color(0xFF1D4ED8);

  // ── Intermunicipal (tema nocturno premium de las pantallas intercity) ─────
  static const Color intercityBg = Color(0xFF0F172A); // fondo profundo
  static const Color intercitySurface = Color(0xFF1E293B); // tarjetas/paneles
  static const Color intercityOutline = Color(0xFF334155); // bordes y hints
  static const Color intercityOutlineSoft = Color(0xFF475569);
  static const Color intercityTextMuted = Color(0xFF64748B); // texto secundario
  static const Color intercityTextDim = Color(0xFF94A3B8); // texto terciario
  static const Color intercityTextSoft = Color(0xFFCBD5E1); // texto suave
  static const Color intercityAccent = Color(0xFF93C5FD); // acento azul claro
  static const Color intercityBrand = Color(0xFF1E3A8A); // azul intermunicipal
  static const Color intercityBrandDark = Color(0xFF172554); // fin del degradé
  // Verde "en vivo" (conductores cercanos en línea) — más brillante que el
  // primary de marca; se usa en badges de disponibilidad del mapa.
  static const Color liveGreen = Color(0xFF22C55E);
  static const Color liveGreenBright = Color(0xFF4ADE80);

  // ── Tipos de servicio ─────────────────────────────────────────────────────
  static const Color serviceParticular = Color(0xFF3949AB);
  static const Color serviceTaxi = Color(0xFFF57F17);
  static const Color serviceMoto = Color(0xFFE64A19);
  static const Color serviceMotocarro = Color(0xFF5D4037);
  static const Color serviceEnvios = Color(0xFF00695C);

  static const Color serviceParticularContainer = Color(0xFFE8EAF6);
  static const Color serviceTaxiContainer = Color(0xFFFFF8E1);
  static const Color serviceMotoContainer = Color(0xFFFBE9E7);
  static const Color serviceMotocarroContainer = Color(0xFFEFEBE9);

  // Rubros de comercio que no son un servicio de ZIPA.
  static const Color licores = Color(0xFF7B1FA2);
  static const Color licoresContainer = Color(0xFFF3E5F5);
  static const Color carnes = Color(0xFFC62828);
  static const Color carnesContainer = Color(0xFFFFEBEE);
  static const Color serviceEnviosContainer = Color(0xFFE0F2F1);

  // ── Mapa ──────────────────────────────────────────────────────────────────
  static const Color routeColor = Color(0xFF1565C0);
  static const Color pickupMarker = Color(0xFF00C853);
  static const Color destinationMarker = Color(0xFFDC2626);

  // ── UI miscelánea ─────────────────────────────────────────────────────────
  static const Color divider = Color(0xFFE5E7EB);
  static const Color dividerDark = Color(0xFF2E3347);
  static const Color shadow = Color(0x14000000);
  static const Color shadowMedium = Color(0x29000000);
  static const Color star = Color(0xFFFBBF24);
  static const Color starContainer = Color(0xFFFEF9C3);
  // Texto legible sobre starContainer (ámbar oscuro).
  static const Color starText = Color(0xFF78350F);
  static const Color overlay = Color(0x80000000);
  static const Color overlayLight = Color(0x33000000);
}
