/**
 * Los grupos de opciones que tiene casi cualquier local de cada rubro.
 *
 * El editor sabe hacerlos todos, pero «obligatorio, mínimo 1, máximo 1, a $0»
 * no es como piensa el dueño: piensa en «el acompañamiento», en «el corte» o
 * en «la talla». Con la plantilla solo escribe sus opciones. Van casi vacías a
 * propósito: rellenarlas sería escribirle el catálogo, y un «Guardar»
 * distraído le ofrecería al cliente algo que el local no tiene.
 */
import type { CategoriaComercio } from './perfil-catalogo'

export interface GrupoPlantilla {
  name: string
  required: boolean
  minSelect: number
  maxSelect: number
  options: Array<{ name: string; priceDelta: number; stockUnits?: number }>
}
export interface PlantillaOpciones { etiqueta: string; ayuda: string; grupo: GrupoPlantilla }

const elegirUno = (name: string, ejemplos: string[] = []): GrupoPlantilla => ({
  name, required: true, minSelect: 1, maxSelect: 1,
  options: [...ejemplos, ''].map((n) => ({ name: n, priceDelta: 0 })),
})

const COMIDA: readonly PlantillaOpciones[] = [
  {
    etiqueta: 'Acompañamiento a escoger',
    ayuda: 'Viene con el plato: papa, arroz, patacón… El cliente escoge uno.',
    grupo: elegirUno('Acompañamiento', ['Papa a la francesa']),
  },
  {
    etiqueta: 'Adicionales que se cobran',
    ayuda: 'Queso, huevo, tocineta… Se suman al precio.',
    grupo: { name: 'Adicionales', required: false, minSelect: 0, maxSelect: 10, options: [{ name: '', priceDelta: 0 }] },
  },
  { etiqueta: 'Tamaño', ayuda: 'Personal, mediana, familiar… Se escoge uno.', grupo: elegirUno('Tamaño') },
]

const CARNES: readonly PlantillaOpciones[] = [
  {
    etiqueta: 'Cómo la quiere cortada',
    ayuda: 'En bistec, molida, en trozos… Sin costo: el cliente escoge uno.',
    grupo: elegirUno('Corte', ['En bistec', 'Molida', 'En trozos', 'Entera']),
  },
  {
    etiqueta: 'Cuánto lleva',
    ayuda: 'Una libra, kilo… Pon en cada una lo que suma sobre el precio base.',
    grupo: elegirUno('Peso', ['1 libra']),
  },
]

const LICORES: readonly PlantillaOpciones[] = [
  {
    etiqueta: 'Presentación',
    ayuda: 'Unidad, six pack, canasta… Pon lo que suma cada una.',
    // Las unidades van puestas porque son las que se olvidan: sin ellas, un six
    // pack descuenta una botella y la app vende cinco que ya no hay.
    grupo: {
      ...elegirUno('Presentación'),
      options: [
        { name: 'Unidad', priceDelta: 0 },
        { name: 'Six pack', priceDelta: 0, stockUnits: 6 },
        { name: '', priceDelta: 0 },
      ],
    },
  },
]

const TIENDA: readonly PlantillaOpciones[] = [
  { etiqueta: 'Talla', ayuda: 'S, M, L… o 36, 37, 38. Se escoge una.', grupo: elegirUno('Talla') },
  { etiqueta: 'Color', ayuda: 'Negro, blanco… Se escoge uno.', grupo: elegirUno('Color') },
]

export const PLANTILLAS: Record<CategoriaComercio, readonly PlantillaOpciones[]> = {
  restaurant: COMIDA,
  supermarket: LICORES,
  pharmacy: LICORES,
  store: TIENDA,
  liquor: LICORES,
  butcher: CARNES,
  other: TIENDA,
}

export function plantillasDe(categoria?: string | null): readonly PlantillaOpciones[] {
  return categoria && categoria in PLANTILLAS ? PLANTILLAS[categoria as CategoriaComercio] : COMIDA
}
