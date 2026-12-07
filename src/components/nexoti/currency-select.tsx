"use client";
// Nexo TI — selector de moneda dinámico (multimoneda)
// Se alimenta de /api/currencies: al agregar o quitar monedas en Administración,
// todos los selects de moneda del sistema se actualizan automáticamente.
import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useCurrencyOptions } from "@/lib/nexoti/hooks";

interface CurrencySelectProps {
  id?: string;
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  className?: string;
}

export function CurrencySelect({ id, value, onChange, disabled, className }: CurrencySelectProps) {
  const { options, defaultCode, isLoading } = useCurrencyOptions(value);

  // Si el valor actual no es válido (primera vez o moneda retirada), usa la predeterminada
  useEffect(() => {
    if (!isLoading && options.length > 0 && !options.some((o) => o.value === value)) {
      onChange(defaultCode);
    }
  }, [isLoading, options, value, defaultCode, onChange]);

  return (
    <Select value={value} onValueChange={onChange} disabled={disabled || isLoading}>
      <SelectTrigger id={id} aria-label="Moneda" className={className}>
        <SelectValue placeholder={isLoading ? "Cargando monedas…" : "Moneda"} />
      </SelectTrigger>
      <SelectContent>
        {isLoading ? (
          <div className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Cargando…
          </div>
        ) : (
          options.map((o) => (
            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
          ))
        )}
      </SelectContent>
    </Select>
  );
}
