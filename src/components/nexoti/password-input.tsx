"use client";

/**
 * Nexo TI — Campo de contraseña con alternador de visibilidad
 *
 * Envuelve el Input de shadcn/ui y añade un botón fantasma (Eye/EyeOff de
 * lucide-react) para mostrar/ocultar la clave. El componente controla
 * internamente `type` (password ⇄ text), por lo que el consumidor no puede
 * fijarlo (se omite de las props).
 *
 * - El botón NO roba el foco del input al hacer click (onMouseDown con
 *   preventDefault), evitando disparar onBlur del formulario.
 * - Accesible por teclado (tabIndex, Enter/Espacio) y con aria-label dinámico
 *   ("Mostrar contraseña" / "Ocultar contraseña") + aria-pressed.
 * - Colores neutrales de la marca (sin azul): text-muted-foreground →
 *   hover:text-foreground.
 */
import * as React from "react";
import { Eye, EyeOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Props del Input de shadcn salvo `type` (gestionado internamente). */
export type PasswordInputProps = Omit<
  React.ComponentProps<typeof Input>,
  "type"
>;

function PasswordInput({ className, disabled, ...props }: PasswordInputProps) {
  const [visible, setVisible] = React.useState(false);

  return (
    <div data-slot="password-input" className="relative w-full">
      <Input
        {...props}
        type={visible ? "text" : "password"}
        disabled={disabled}
        className={cn("pr-10", className)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        tabIndex={0}
        onClick={() => setVisible((v) => !v)}
        // Evita que el click mueva el foco fuera del input (no dispara onBlur)
        onMouseDown={(e) => e.preventDefault()}
        disabled={disabled}
        aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
        aria-pressed={visible}
        className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
      >
        {visible ? (
          <EyeOff className="size-4" aria-hidden="true" />
        ) : (
          <Eye className="size-4" aria-hidden="true" />
        )}
      </Button>
    </div>
  );
}

export default PasswordInput;
export { PasswordInput };
