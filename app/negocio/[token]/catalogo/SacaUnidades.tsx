'use client'

import { CAMPO } from '../../../ui'

/**
 * Cuántas unidades del inventario salen con esta presentación. Un six pack, 6.
 * Vacío = una, que es lo normal en una talla o un color.
 */
export function SacaUnidades({
  value, onChange,
}: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <label className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
      Saca del inventario
      <span className="inline-block w-16 shrink-0">
        <input
          className={CAMPO}
          inputMode="numeric"
          placeholder="1"
          value={value === null ? '' : String(value)}
          onChange={(e) => {
            const n = Number(e.target.value.replace(/\D/g, ''))
            onChange(n > 0 ? n : null)
          }}
          maxLength={3}
        />
      </span>
      {value !== null && value > 1 ? 'unidades' : 'unidad'}
    </label>
  )
}
