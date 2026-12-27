import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexum_client/app/theme/app_colors.dart';
import 'package:nexum_client/app/theme/zipa_tokens.dart';
import 'package:nexum_client/shared/providers/ciudad_provider.dart';

/// «Estás viendo Ocaña · Cambiar». Con una sola ciudad no ocupa nada.
class SelectorCiudad extends ConsumerWidget {
  const SelectorCiudad({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = ref.watch(ciudadesProvider).valueOrNull;
    final actual = c?.actual;
    if (c == null || !c.hayVarias || actual == null) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
      child: Align(
        alignment: Alignment.centerLeft,
        child: Material(
          color: context.zHundida,
          borderRadius: BorderRadius.circular(22),
          child: InkWell(
            borderRadius: BorderRadius.circular(22),
            onTap: () => _elegir(context, ref, c, actual),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 14),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(Icons.location_city_rounded,
                        size: 18, color: context.zTexto2),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        actual.nombre,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                          color: context.zTexto,
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Icon(Icons.expand_more_rounded,
                        size: 18, color: context.zTexto2),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _elegir(
    BuildContext context,
    WidgetRef ref,
    CiudadesZipa c,
    CiudadZipa actual,
  ) async {
    final elegida = await showModalBottomSheet<CiudadZipa>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        top: false,
        child: ConstrainedBox(
          constraints:
              BoxConstraints(maxHeight: MediaQuery.sizeOf(ctx).height * 0.7),
          child: ListView(
            shrinkWrap: true,
            children: [
              for (final x in c.ciudades)
                ListTile(
                  title: Text(x.nombre),
                  subtitle: Text(
                    x.slug == c.aqui ? 'Donde estás' : (x.departamento ?? ''),
                  ),
                  trailing: x.slug == actual.slug
                      ? const Icon(Icons.check_circle_rounded,
                          color: AppColors.primary)
                      : null,
                  onTap: () => Navigator.of(ctx).pop(x),
                ),
            ],
          ),
        ),
      ),
    );
    if (elegida != null) {
      await ref.read(ciudadesProvider.notifier).elegir(elegida);
    }
  }
}
