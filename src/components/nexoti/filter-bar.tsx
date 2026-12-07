"use client";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Option } from "@/lib/nexoti/constants";

interface FilterBarProps {
  q: string;
  onQ: (v: string) => void;
  filters?: {
    key: string;
    value: string;
    onChange: (v: string) => void;
    options: Option[];
    placeholder?: string;
  }[];
}

export function FilterBar({ q, onQ, filters = [] }: FilterBarProps) {
  const hasActive = q !== "" || filters.some((f) => f.value !== "" && f.value !== "todos");
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="relative flex-1 sm:max-w-xs">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={q}
          onChange={(e) => onQ(e.target.value)}
          placeholder="Buscar…"
          className="h-9 bg-card pl-9"
          aria-label="Buscar en la tabla"
        />
      </div>
      {filters.map((f) => (
        <Select key={f.key} value={f.value} onValueChange={f.onChange}>
          <SelectTrigger className="h-9 w-full bg-card sm:w-44" aria-label={f.placeholder || f.key}>
            <SelectValue placeholder={f.placeholder || "Filtro"} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos</SelectItem>
            {f.options.map((o) => (
              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      ))}
      {hasActive && (
        <Button
          variant="ghost"
          size="sm"
          className="h-9 text-muted-foreground hover:text-foreground"
          onClick={() => { onQ(""); filters.forEach((f) => f.onChange("todos")); }}
        >
          <X className="mr-1 h-4 w-4" aria-hidden="true" /> Limpiar
        </Button>
      )}
    </div>
  );
}
