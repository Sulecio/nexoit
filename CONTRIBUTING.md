# Cómo contribuir

Gracias por tu interés en mejorar Nexo TI.

## Flujo de trabajo

1. Haz un fork y crea una rama descriptiva (`feature/rf-xxx-descripcion` o `fix/descripcion`).
2. Verifica que tu clon pasa las **tres puertas**:

   ```bash
   bun run lint        # ESLint — 0 errores
   bunx tsc --noEmit   # TypeScript estricto
   bun test props/     # 78 pruebas de propiedades
   ```

3. Abre un pull request hacia `main` completando la plantilla.

La CI repite exactamente esas tres puertas en cada PR; un PR con cualquiera en rojo no se revisa.

## Convenciones del proyecto

- **Idioma**: todo el texto de UI, documentación y comentarios de código en **español**.
- **Estilo**: TypeScript estricto; usa los componentes shadcn/ui existentes y los iconos `lucide-react` antes de crear componentes nuevos.
- **Dominio**: los enums de Prisma se modelan como `String` validados con constantes de TypeScript (`src/lib/nexoti/constants.ts`); nunca enums nativos.
- **APIs**: rutas en `src/app/api/**` siguiendo el patrón de autenticación y el shape de errores del repositorio.
- **Datos**: cambios de esquema en `prisma/schema.prisma` (dual SQLite/MariaDB) aplicados con `bun run db:push`.

## Reportar problemas

Abre un issue con: pasos para reproducir, resultado esperado vs. obtenido, y la versión afectada.
