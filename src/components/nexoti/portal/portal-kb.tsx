"use client";
// Nexo TI — Portal del cliente · centro de ayuda (v4.4.2, RF-100/T208)
// Porta la antigua KbPortalSection + ArticleReaderDialog: categorías públicas
// (GET /api/kb/categories), artículos publicados con búsqueda con debounce y
// filtro por categoría (GET /api/kb/articles?status=publicado), destacados y
// lector en Dialog con Markdown GFM (react-markdown + remark-gfm) e incremento
// de vistas (GET /api/kb/articles/[id]?incrementViews=1). ArticleReaderDialog
// se exporta porque el inicio también lo usa para los artículos destacados.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle, BookOpen, Eye, Search, Star,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/nexoti/page-parts";
import { apiGet, fmtDateTime } from "@/lib/nexoti/api";
import type { KbArticle, KbCategory, ListResponse } from "@/lib/nexoti/types";
import { cn } from "@/lib/utils";
import { KB_CAT_ALL } from "./portal-shared";

export function PortalKb() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState<string>(KB_CAT_ALL);
  const [readerId, setReaderId] = useState<string | null>(null);

  // Búsqueda con debounce de 300 ms (port exacto).
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const catsQ = useQuery({
    queryKey: ["portal-kb-categories"],
    queryFn: () => apiGet<ListResponse<KbCategory>>("/api/kb/categories"),
  });
  const cats = (catsQ.data?.data ?? []).filter((c) => c.isPublic);

  const articlesQ = useQuery({
    queryKey: ["portal-kb-articles", q, categoryId],
    queryFn: () =>
      apiGet<ListResponse<KbArticle>>(
        `/api/kb/articles?status=publicado&q=${encodeURIComponent(q)}` +
        (categoryId !== KB_CAT_ALL ? `&categoryId=${categoryId}` : "")
      ),
  });
  const articles = articlesQ.data?.data ?? [];
  const featured = articles.filter((a) => a.featured);
  const regular = articles.filter((a) => !a.featured);
  const showFeatured = !q && categoryId === KB_CAT_ALL;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-2.5 text-xl font-semibold tracking-tight sm:text-2xl">
          <span
            aria-hidden="true"
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--brand)]/10 text-[var(--brand)] dark:bg-[var(--brand-bright)]/15 dark:text-[var(--brand-bright)]"
          >
            <BookOpen className="h-5 w-5" />
          </span>
          Centro de ayuda
        </h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Guías rápidas y preguntas frecuentes para resolver por tu cuenta.
        </p>
      </div>

      {/* Búsqueda */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={qInput}
          onChange={(e) => setQInput(e.target.value)}
          placeholder="Buscar en la base de conocimiento… (ej. contraseña, Outlook, SAP)"
          className="h-11 rounded-xl pl-9 shadow-sm"
          aria-label="Buscar artículos"
        />
      </div>

      {/* Categorías */}
      {!catsQ.isLoading && cats.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por categoría">
          <button
            type="button"
            onClick={() => setCategoryId(KB_CAT_ALL)}
            aria-pressed={categoryId === KB_CAT_ALL}
            className={cn(
              "min-h-9 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              categoryId === KB_CAT_ALL
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card hover:bg-muted"
            )}
          >
            Todas
          </button>
          {cats.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategoryId(c.id)}
              aria-pressed={categoryId === c.id}
              className={cn(
                "min-h-9 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                categoryId === c.id
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card hover:bg-muted"
              )}
            >
              {c.icon ? <span aria-hidden="true" className="mr-1">{c.icon}</span> : null}
              {c.name}
              <span className="ml-1 opacity-70">({c._count?.articles ?? 0})</span>
            </button>
          ))}
        </div>
      )}

      {articlesQ.isLoading ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : articlesQ.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudo cargar el centro de ayuda"
          description={articlesQ.error instanceof Error ? articlesQ.error.message : "Error desconocido"}
        />
      ) : articles.length === 0 ? (
        <EmptyState
          icon={<BookOpen aria-hidden="true" />}
          title={q || categoryId !== KB_CAT_ALL ? "Sin resultados" : "Aún no hay artículos publicados"}
          description={
            q || categoryId !== KB_CAT_ALL
              ? "Prueba con otro término o selecciona otra categoría."
              : "Vuelve pronto: estamos preparando guías de autoayuda."
          }
        />
      ) : (
        <>
          {/* Destacados */}
          {showFeatured && featured.length > 0 && (
            <section aria-label="Artículos destacados" className="space-y-2">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Star className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" /> Destacados
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {featured.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setReaderId(a.id)}
                    className="rounded-xl border border-primary/25 bg-primary/5 p-4 text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <h3 className="font-semibold leading-snug">{a.title}</h3>
                    {a.summary && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{a.summary}</p>}
                    <span className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                      <Eye className="h-3 w-3" aria-hidden="true" /> {a.views} vistas
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Listado */}
          <section aria-label="Artículos" className="space-y-2">
            {(showFeatured ? regular : articles).map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setReaderId(a.id)}
                className="flex w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden="true"
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--brand)]/10 text-[var(--brand)] dark:bg-[var(--brand-bright)]/15 dark:text-[var(--brand-bright)]"
                >
                  <BookOpen className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold leading-snug">{a.title}</span>
                    {a.featured && !showFeatured && (
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" aria-label="Destacado" />
                    )}
                  </span>
                  {a.summary && (
                    <span className="mt-0.5 block line-clamp-2 text-sm text-muted-foreground">{a.summary}</span>
                  )}
                  <span className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {a.category && (
                      <Badge variant="secondary" className="text-[11px] font-normal">{a.category.name}</Badge>
                    )}
                    <span className="flex items-center gap-1">
                      <Eye className="h-3 w-3" aria-hidden="true" /> {a.views}
                    </span>
                    <span>Actualizado {fmtDateTime(a.updatedAt)}</span>
                  </span>
                </span>
              </button>
            ))}
          </section>
        </>
      )}

      {/* Lector de artículo */}
      <ArticleReaderDialog articleId={readerId} onClose={() => setReaderId(null)} />
    </div>
  );
}

/** Lector de artículo con incremento de vistas (GET ?incrementViews=1). */
export function ArticleReaderDialog({ articleId, onClose }: { articleId: string | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ["portal-kb-article", articleId],
    queryFn: () => apiGet<KbArticle>(`/api/kb/articles/${articleId}?incrementViews=1`),
    enabled: !!articleId,
  });
  const a = q.data;

  return (
    <Dialog open={!!articleId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {q.isLoading ? (
          <div className="space-y-3" aria-busy="true">
            <DialogHeader className="sr-only p-0">
              <DialogTitle>Cargando artículo</DialogTitle>
              <DialogDescription>Cargando el contenido del artículo</DialogDescription>
            </DialogHeader>
            <Skeleton className="h-7 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : q.isError || !a ? (
          <>
            <DialogHeader className="sr-only p-0">
              <DialogTitle>Artículo no disponible</DialogTitle>
              <DialogDescription>No se pudo cargar el artículo</DialogDescription>
            </DialogHeader>
            <EmptyState
              icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
              title="No se pudo cargar el artículo"
              description={q.error instanceof Error ? q.error.message : "Error desconocido"}
            />
          </>
        ) : (
          <>
            <DialogHeader>
              <div className="flex flex-wrap items-center gap-1.5">
                {a.category && (
                  <Badge variant="secondary" className="text-xs">{a.category.name}</Badge>
                )}
                {a.featured && (
                  <Badge
                    variant="outline"
                    className="gap-1 border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
                  >
                    <Star className="h-3 w-3 fill-amber-400 text-amber-500" aria-hidden="true" /> Destacado
                  </Badge>
                )}
              </div>
              <DialogTitle className="text-left text-xl leading-snug">{a.title}</DialogTitle>
              <DialogDescription className="text-left">
                {a.views} {a.views === 1 ? "vista" : "vistas"} · Actualizado {fmtDateTime(a.updatedAt)}
              </DialogDescription>
            </DialogHeader>
            {a.summary && (
              <p className="rounded-lg bg-muted/50 p-3 text-sm font-medium text-muted-foreground">{a.summary}</p>
            )}
            <div className="min-h-0">
              {/* Markdown completo (GFM: tablas, listas de tareas, tachado…) */}
              <div className="prose prose-sm dark:prose-invert max-w-none">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{a.body}</ReactMarkdown>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
