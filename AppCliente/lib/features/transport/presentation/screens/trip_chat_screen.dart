import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:dio/dio.dart';
import 'package:image_picker/image_picker.dart';

import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/adaptive_colors.dart';
import 'package:nexum_client/core/config/api_config.dart';
import 'package:nexum_client/core/network/api_client.dart';
import 'package:nexum_client/shared/services/transport_ws_service.dart';
import 'package:nexum_client/features/moderacion/presentation/reportar_sheet.dart';
import 'package:nexum_client/app/theme/contraste.dart';

/// Chat en vivo del viaje normal (pasajero ↔ conductor). Reutiliza el WS
/// singleton (`client_auth`) y el canal persistente `subscribe_trip_chat`.
class TripChatScreen extends ConsumerStatefulWidget {
  const TripChatScreen({
    required this.tripId,
    required this.peerName,
    this.miId,
    this.onLlamar,
    super.key,
  });

  final String tripId;
  final String peerName;

  /// Llamar desde el propio chat. Nulo donde no hay a quién llamar (el chat de
  /// grupo del viaje por puestos).
  final VoidCallback? onLlamar;

  /// Su propio id, SOLO en el chat de grupo del viaje por puestos: ahí varios
  /// pasajeros escriben con el rol «client», y sin el id se pintarían como
  /// suyos los mensajes de los demás. En los chats de uno a uno va nulo y
  /// todo sigue como siempre.
  final String? miId;

  @override
  ConsumerState<TripChatScreen> createState() => _TripChatScreenState();
}

class _TripMsg {
  const _TripMsg({
    required this.id,
    required this.mine,
    required this.body,
    required this.imageUrl,
    required this.sentAt,
    this.senderName,
  });
  final String id;
  final bool mine;
  final String body;
  final String? imageUrl;
  final DateTime sentAt;

  /// Quién lo escribió: solo llega en el chat de grupo del viaje por puestos.
  final String? senderName;

  factory _TripMsg.fromJson(Map<String, dynamic> j, {String? miId}) => _TripMsg(
        id: (j['id'] as String?) ?? '',
        mine: (j['senderRole'] as String?) == 'client' &&
            (miId == null || j['senderId'] == miId),
        body: (j['body'] as String?) ?? '',
        imageUrl: j['imageUrl'] as String?,
        sentAt: DateTime.tryParse((j['sentAt'] as String?) ?? '')?.toLocal() ?? DateTime.now(),
        senderName: j['senderName'] as String?,
      );
}

class _TripChatScreenState extends ConsumerState<TripChatScreen> {
  final _ws = TransportWsService();
  final _ctrl = TextEditingController();
  final _scroll = ScrollController();
  final List<_TripMsg> _messages = [];
  StreamSubscription<TripChatEvent>? _sub;

  @override
  void initState() {
    super.initState();
    _sub = _ws.tripChatEvents.listen(_onEvent);
    // El cliente usa polling REST para el tracking, así que el WS puede NO estar
    // conectado al abrir el chat (antes: subscribeTripChat sobre un canal nulo =
    // no-op silencioso → "el chat no funciona"). Conectamos primero; si ya está
    // conectado, connect() devuelve de inmediato. subscribeTripChat registra la
    // suscripción y el backend responde con el historial.
    unawaited(_ws.connect().then((_) {
      if (mounted) _ws.subscribeTripChat(widget.tripId);
    }));
  }

  void _onEvent(TripChatEvent e) {
    if (e.tripId != null && e.tripId != widget.tripId) return;
    if (e.history != null) {
      setState(() {
        _messages
          ..clear()
          ..addAll(e.history!.map((m) => _TripMsg.fromJson(m, miId: widget.miId)));
      });
      _scrollToBottom();
    } else if (e.message != null) {
      final m = _TripMsg.fromJson(e.message!, miId: widget.miId);
      if (_messages.any((x) => x.id == m.id)) return;
      setState(() => _messages.add(m));
      _scrollToBottom();
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        _scroll.animateTo(
          _scroll.position.maxScrollExtent,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOut,
        );
      }
    });
  }

  void _send() {
    final text = _ctrl.text.trim();
    if (text.isEmpty) return;
    _ws.sendTripChat(widget.tripId, text);
    _ctrl.clear();
  }

  bool _uploading = false;

  /// Deja elegir entre la cámara y la galería.
  ///
  /// Antes abría la galería directamente: para mandar la foto de algo que está
  /// pasando ahora —el paquete, la fachada, un daño— había que salir de la app,
  /// tomar la foto y volver.
  Future<ImageSource?> _elegirOrigenFoto() {
    return showModalBottomSheet<ImageSource>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_rounded),
              title: const Text('Tomar foto'),
              onTap: () => Navigator.of(ctx).pop(ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_rounded),
              title: const Text('Elegir de la galería'),
              onTap: () => Navigator.of(ctx).pop(ImageSource.gallery),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _sendPhoto() async {
    final origen = await _elegirOrigenFoto();
    if (origen == null || !mounted) return;
    final picked = await ImagePicker().pickImage(source: origen, imageQuality: 80);
    if (picked == null || !mounted) return;
    setState(() => _uploading = true);
    try {
      final bytes = await picked.readAsBytes();
      final form = FormData.fromMap({
        'file': MultipartFile.fromBytes(
          bytes,
          filename: picked.name,
          contentType: DioMediaType('image', 'jpeg'),
        ),
      });
      // El mensaje llega de vuelta por WS (dedup por id), así que no lo añadimos aquí.
      await ref.read(apiClientProvider).post<Map<String, dynamic>>(
            '/client/trips/${widget.tripId}/chat/photo',
            data: form,
          );
    } on DioException catch (e) {
      // "No se pudo enviar la foto" a secas era un `catch (_)` mudo: si el
      // backend rechaza por autorización, tamaño o tipo de archivo, el
      // motivo real se perdía y no había forma de diagnosticar el fallo
      // sin acceso al servidor. El backend explica POR QUÉ, igual que ya
      // se hace al crear un pedido.
      if (mounted) {
        final data = e.response?.data;
        final motivo =
            data is Map<String, dynamic> ? data['error'] as String? : null;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(motivo ?? 'No se pudo enviar la foto: ${e.message}'),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('No se pudo enviar la foto: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  void _viewImage(String url) {
    showDialog<void>(
      context: context,
      builder: (_) => Dialog(
        backgroundColor: Colors.black,
        insetPadding: const EdgeInsets.all(12),
        child: Stack(
          children: [
            InteractiveViewer(
              child: Center(child: Image.network(ApiConfig.resolveUrl(url))),
            ),
            Positioned(
              top: 4,
              right: 4,
              child: IconButton(
                tooltip: 'Cerrar',
                icon: const Icon(Icons.close_rounded, color: Colors.white),
                onPressed: () => Navigator.of(context).pop(),
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  void dispose() {
    _ws.unsubscribeTripChat(widget.tripId);
    _sub?.cancel();
    _ctrl.dispose();
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: context.backgroundColor,
      appBar: AppBar(
        backgroundColor: context.surfaceColor,
        foregroundColor: context.textPrimaryColor,
        elevation: 0,
        title: Text(widget.peerName),
        actions: [
          if (widget.onLlamar != null)
            IconButton(
              icon: const Icon(Icons.call_rounded),
              tooltip: 'Llamar',
              onPressed: widget.onLlamar,
            ),
          // El botón va AQUÍ, en la pantalla del chat, y no escondido en los
          // ajustes de la cuenta: es donde está el contenido y donde lo busca
          // quien acaba de recibir algo que no debería.
          IconButton(
            icon: const Icon(Icons.flag_outlined),
            tooltip: 'Reportar',
            onPressed: () async {
              final enviado = await mostrarReporte(
                context,
                ref,
                tipo: 'chat_message',
                objetivoId: widget.tripId,
                queSeReporta: 'esta conversación',
              );
              if (enviado && context.mounted) {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content: Text('Gracias. Lo revisa una persona del equipo.'),
                  ),
                );
              }
            },
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: _messages.isEmpty
                ? Center(
                    child: Text(
                      'Escribe para coordinar con tu conductor.',
                      style: TextStyle(color: context.textSecondaryColor),
                    ),
                  )
                : ListView.builder(
                    controller: _scroll,
                    padding: const EdgeInsets.all(16),
                    itemCount: _messages.length,
                    itemBuilder: (_, i) => _Bubble(msg: _messages[i], onTapImage: _viewImage),
                  ),
          ),
          _composer(),
        ],
      ),
    );
  }

  Widget _composer() => SafeArea(
        top: false,
        child: Container(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
          decoration: BoxDecoration(
            color: context.surfaceColor,
            border: Border(top: BorderSide(color: context.outlineColor)),
          ),
          child: Row(
            children: [
              IconButton(
                onPressed: _uploading ? null : _sendPhoto,
                icon: _uploading
                    ? const SizedBox(
                        width: 18, height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.primary))
                    : const Icon(Icons.photo_camera_rounded, color: AppColors.primary),
                tooltip: 'Enviar foto',
              ),
              Expanded(
                child: TextField(
                  controller: _ctrl,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => _send(),
                  decoration: InputDecoration(
                    hintText: 'Mensaje…',
                    filled: true,
                    fillColor: context.surfaceVariantColor,
                    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(24),
                      borderSide: BorderSide.none,
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              CircleAvatar(
                backgroundColor: AppColors.primary,
                child: IconButton(
                  tooltip: 'Enviar',
                  icon: const Icon(Icons.send_rounded, color: textoSobreMarca, size: 20),
                  onPressed: _send,
                ),
              ),
            ],
          ),
        ),
      );
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.msg, required this.onTapImage});

  final _TripMsg msg;
  final void Function(String url) onTapImage;

  @override
  Widget build(BuildContext context) {
    final mine = msg.mine;
    final time =
        '${msg.sentAt.hour.toString().padLeft(2, '0')}:${msg.sentAt.minute.toString().padLeft(2, '0')}';
    final hasImage = msg.imageUrl != null && msg.imageUrl!.isNotEmpty;

    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: hasImage
            ? const EdgeInsets.all(4)
            : const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.74),
        decoration: BoxDecoration(
          color: mine ? AppColors.primary : context.surfaceColor,
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(16),
            topRight: const Radius.circular(16),
            bottomLeft: Radius.circular(mine ? 16 : 4),
            bottomRight: Radius.circular(mine ? 4 : 16),
          ),
          border: mine ? null : Border.all(color: context.outlineColor),
        ),
        child: Column(
          crossAxisAlignment: mine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
          children: [
            // En el chat de grupo del viaje por puestos: quién lo escribió.
            if (!mine && msg.senderName != null)
              Padding(
                padding: EdgeInsets.fromLTRB(hasImage ? 6 : 0, hasImage ? 2 : 0, 0, 2),
                child: Text(
                  msg.senderName!,
                  style: TextStyle(
                    color: context.textSecondaryColor,
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            if (hasImage)
              GestureDetector(
                onTap: () => onTapImage(msg.imageUrl!),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(12),
                  child: Image.network(
                    ApiConfig.resolveUrl(msg.imageUrl!),
                    width: 200,
                    height: 200,
                    fit: BoxFit.cover,
                    errorBuilder: (_, __, ___) => Container(
                      width: 200,
                      height: 120,
                      color: Colors.black12,
                      child: const Icon(Icons.broken_image_outlined, color: Colors.white70),
                    ),
                  ),
                ),
              )
            else
              Text(
                msg.body,
                style: TextStyle(
                  color: mine ? Colors.white : context.textPrimaryColor,
                  fontSize: 14.5,
                ),
              ),
            const SizedBox(height: 2),
            Padding(
              padding: hasImage ? const EdgeInsets.only(right: 6) : EdgeInsets.zero,
              child: Text(
                time,
                style: TextStyle(
                  color: mine ? Colors.white70 : context.textTertiaryColor,
                  fontSize: 10.5,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
