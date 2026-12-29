/// «Avisos»: lo que ZIPA mandó y sigue vigente, para leerlo con calma.
///
/// La campana del inicio llevaba a Pedidos porque no había nada que enseñar.
/// Ahora el servidor guarda cada aviso, y aquí se queda aunque la notificación
/// ya no esté en el teléfono.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:nexum_client/app/theme/zipa_icon.dart';
import 'package:nexum_client/app/theme/zipa_tokens.dart';
import 'package:nexum_client/core/utils/safe_back.dart';
import 'package:nexum_client/features/avisos/data/avisos_api.dart';
import 'package:nexum_client/shared/widgets/estados_zipa.dart';

class AvisosScreen extends ConsumerStatefulWidget {
  const AvisosScreen({super.key});

  @override
  ConsumerState<AvisosScreen> createState() => _AvisosScreenState();
}

class _AvisosScreenState extends ConsumerState<AvisosScreen> {
  @override
  void initState() {
    super.initState();
    // Se pregunta otra vez al abrir: quien entra por el punto rojo, o porque
    // le acaba de sonar uno, quiere el de ahora.
    unawaited(Future.microtask(() => ref.invalidate(avisosProvider)));
  }

  @override
  Widget build(BuildContext context) {
    // Lo que se enseña queda leído. Con `listen` y no en `build`: escribir en
    // otro proveedor mientras se construye revienta.
    ref.listen(avisosProvider, (_, nuevo) {
      final lista = nuevo.valueOrNull;
      if (lista == null || nuevo.isLoading) return;
      unawaited(
        ref.read(avisosVistosProvider.notifier).marcar(lista.map((a) => a.id)),
      );
    });
    final avisos = ref.watch(avisosProvider);

    return Scaffold(
      backgroundColor: context.zFondo,
      appBar: AppBar(
        backgroundColor: context.zFondo,
        title: const Text('Avisos'),
        leading: IconButton(
          tooltip: 'Volver',
          icon: const Icon(Icons.arrow_back_rounded),
          onPressed: () => safeBack(context),
        ),
      ),
      body: RefreshIndicator(
        color: ZipaTokens.marca,
        onRefresh: () => ref.refresh(avisosProvider.future),
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
          children: avisos.when(
            skipLoadingOnRefresh: true,
            loading: () => const [EsqueletoFilas(cuantas: 3)],
            error: (_, __) => [
              EstadoZipa(
                icono: ZipaIconName.reintentar,
                titulo: 'No pudimos cargar los avisos',
                mensaje: 'Revisa tu conexión e inténtalo otra vez.',
                accion: 'Reintentar',
                onAccion: () => ref.invalidate(avisosProvider),
              ),
            ],
            data: (lista) => lista.isEmpty
                ? [
                    EstadoZipa(
                      icono: ZipaIconName.campana,
                      titulo: 'No hay avisos por ahora',
                      mensaje: 'Aquí te dejamos las promociones y novedades '
                          'de ZIPA.',
                      accion: 'Volver',
                      onAccion: () => safeBack(context),
                    ),
                  ]
                : [for (final a in lista) TarjetaAviso(aviso: a)],
          ),
        ),
      ),
    );
  }
}

class TarjetaAviso extends StatelessWidget {
  const TarjetaAviso({required this.aviso, super.key});

  final AvisoZipa aviso;

  @override
  Widget build(BuildContext context) {
    final fecha = aviso.fecha;
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: context.zSuperficie,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: context.zBorde),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Sin límite de renglones: aquí se viene a leerlo entero.
          Text(
            aviso.aviso.titulo,
            style: TextStyle(
              fontSize: 16.5,
              height: 1.25,
              fontWeight: FontWeight.w800,
              color: context.zTexto,
            ),
          ),
          if (aviso.aviso.cuerpo.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              aviso.aviso.cuerpo,
              style: TextStyle(
                fontSize: 14.5,
                height: 1.45,
                color: context.zTexto2,
              ),
            ),
          ],
          if (fecha != null) ...[
            const SizedBox(height: 10),
            Text(
              DateFormat("d 'de' MMMM, HH:mm", 'es_CO').format(fecha),
              style: TextStyle(fontSize: 12, color: context.zTexto3),
            ),
          ],
        ],
      ),
    );
  }
}
