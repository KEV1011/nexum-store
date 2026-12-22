/**
 * Cómo TRABAJA cada tipo de local, que no es lo mismo que qué vende.
 *
 * `perfil-catalogo.ts` ya decidía el formulario de productos. Pero el resto del
 * portal hablaba de restaurante para todos: una licorera veía «Cocina», «En la
 * plancha» y «Mesas». Un supermercado no cocina: ALISTA, sacando productos de
 * la estantería uno por uno, y por eso su tablero lleva casillas para ir
 * tachando lo que ya está en la bolsa.
 *
 * Sin React ni Next: lo prueba el backend (patrón de `moneda.ts`).
 */
import type { CategoriaComercio } from './perfil-catalogo'

export interface PerfilOperacion {
  /** El tablero donde se prepara el pedido. */
  preparar: {
    /** Nombre en el menú. */
    nombre: string
    /** El estado del pedido mientras se prepara. */
    haciendo: string
    porHacer: string
    listos: string
    volver: string
    vacio: string
    /** Lo que se cuenta: «3 platos por hacer», «3 productos por alistar». */
    uno: string
    varios: string
    accion: string
    /** Casillas para ir tachando lo que ya se sacó. */
    casillas: boolean
  }
  /** Atiende en el salón. Quien ya creó mesas las ve igual, sea lo que sea. */
  mesas: boolean
  /** El encabezado del tiquete que se imprime para preparar. */
  tiquete: string
}

const COCINA: PerfilOperacion = {
  preparar: {
    nombre: 'Cocina', haciendo: 'En preparación', porHacer: 'En la plancha',
    listos: 'Listos para salir', volver: 'Volver a la plancha', vacio: 'No hay nada en la cocina',
    uno: 'plato', varios: 'platos', accion: 'por hacer', casillas: false,
  },
  mesas: true,
  tiquete: 'COCINA',
}

const ALISTAR: PerfilOperacion = {
  preparar: {
    nombre: 'Alistar', haciendo: 'Alistando', porHacer: 'Por alistar',
    listos: 'Listos para entregar', volver: 'Volver a alistar', vacio: 'No hay pedidos por alistar',
    uno: 'producto', varios: 'productos', accion: 'por alistar', casillas: true,
  },
  mesas: false,
  tiquete: 'ALISTAR',
}

/** `Record` a propósito: un rubro nuevo sin decidir cómo trabaja NO COMPILA. */
export const PERFIL_OPERACION: Record<CategoriaComercio, PerfilOperacion> = {
  restaurant: COCINA,
  supermarket: ALISTAR,
  pharmacy: ALISTAR,
  store: ALISTAR,
  liquor: ALISTAR,
  butcher: {
    ...ALISTAR,
    preparar: { ...ALISTAR.preparar, porHacer: 'Por cortar y empacar' },
  },
  other: ALISTAR,
}

/**
 * Sin saber el rubro (cargando, o un servidor anterior que no lo manda) se
 * enseña el de restaurante: es lo que veía todo el mundo hasta ahora.
 */
export function operacionDe(categoria?: string | null): PerfilOperacion {
  return categoria && categoria in PERFIL_OPERACION
    ? PERFIL_OPERACION[categoria as CategoriaComercio]
    : COCINA
}
