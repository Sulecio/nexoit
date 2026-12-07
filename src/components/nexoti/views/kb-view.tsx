"use client";
// Nexo TI — Base de conocimiento (admin, estilo osTicket FAQ)
// Categorías + artículos con borrador/publicado, destacados y vista previa markdown.
import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import {
  BookOpen, Eye, FolderOpen, Layers, Loader2, Pencil, Plus, Search, Star,
  Trash2, X,
} from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, PageHeader } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { MarkdownEditor } from "@/components/nexoti/markdown-editor";
import { apiPatch, fmtDateTime } from "@/lib/nexoti/api";
import { useCreate, useList, useRemove, useUpdate } from "@/lib/nexoti/hooks";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import type { KbArticle, KbCategory, ListResponse } from "@/lib/nexoti/types";

const NONE = "__none__";
const TOTAL_ALL = "__all__";

const kbStatusTone: Record<string, string> = {
  publicado: "border-nx-success/30 bg-nx-success/10 text-nx-success",
  borrador: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning",
};

// ==================== Vista principal ====================

export function KbView() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("todos");
  const [categoryId, setCategoryId] = useState<string>(TOTAL_ALL);

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const catsQ = useList<ListResponse<KbCategory>>(["kb-categories"], "/api/kb/categories");
  const articlesQ = useList<ListResponse<KbArticle>>(["kb-articles"], "/api/kb/articles", {
    q,
    ...(status === "destacados" ? { featured: "1" } : status !== "todos" ? { status } : {}),
  });

  const categories = catsQ.data?.data ?? [];
  const allArticles = useMemo(() => articlesQ.data?.data ?? [], [articlesQ.data]);
  const articles = useMemo(
    () => (categoryId === TOTAL_ALL ? allArticles : allArticles.filter((a) => a.categoryId === categoryId)),
    [allArticles, categoryId]
  );
  const totalArticles = articlesQ.data?.total ?? 0;

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<KbArticle | null>(null);
  const [catFormOpen, setCatFormOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<KbCategory | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<KbArticle | null>(null);
  const [deleteCatTarget, setDeleteCatTarget] = useState<KbCategory | null>(null);

  const removeMut = useRemove("/api/kb/articles", ["kb-articles"], {
    onSuccessMessage: "Artículo eliminado",
    onDone: () => setDeleteTarget(null),
  });
  const removeCatMut = useRemove("/api/kb/categories", ["kb-categories", "kb-articles"], {
    onSuccessMessage: "Categoría eliminada",
    onDone: () => setDeleteCatTarget(null),
  });

  const qc = useQueryClient();
  const toggleFeatured = async (a: KbArticle) => {
    try {
      await apiPatch(`/api/kb/articles/${a.id}`, { featured: !a.featured });
      qc.invalidateQueries({ queryKey: ["kb-articles"] });
      toast.success(a.featured ? "Artículo retirado de destacados" : "Artículo destacado");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo actualizar");
    }
  };

  return (
    <>
      <PageHeader
        title="Base de conocimiento"
        description="Artículos de soporte y preguntas frecuentes que se publican en el portal del cliente."
        actions={
            <>
            <Button
              onClick={() => { setEditing(null); setEditorOpen(true); }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo artículo
            </Button>
            <ContextualHelp modulo="kb" />
            </>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        {/* ---- Categorías ---- */}
        <aside className="rounded-xl border bg-card p-3 lg:sticky lg:top-20">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Layers className="h-3.5 w-3.5" aria-hidden="true" /> Categorías
            </h2>
            <Button
              variant="ghost" size="icon" className="size-9 sm:size-7" aria-label="Nueva categoría"
              onClick={() => { setEditingCat(null); setCatFormOpen(true); }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          {catsQ.isLoading ? (
            <div className="space-y-1.5 p-1" aria-busy="true">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              <CategoryButton
                active={categoryId === TOTAL_ALL}
                name="Todas"
                count={totalArticles}
                onClick={() => setCategoryId(TOTAL_ALL)}
              />
              {categories.map((c) => (
                <CategoryButton
                  key={c.id}
                  active={categoryId === c.id}
                  name={c.name}
                  icon={c.icon}
                  count={c._count?.articles ?? 0}
                  onClick={() => setCategoryId(c.id)}
                  onEdit={() => { setEditingCat(c); setCatFormOpen(true); }}
                  onDelete={() => setDeleteCatTarget(c)}
                />
              ))}
              {categories.length === 0 && (
                <p className="px-2 py-3 text-xs text-muted-foreground">
                  Sin categorías aún. Crea la primera con el botón +.
                </p>
              )}
            </div>
          )}
        </aside>

        {/* ---- Artículos ---- */}
        <section className="min-w-0 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                placeholder="Buscar artículos por título o contenido…"
                className="pl-8"
                aria-label="Buscar artículos"
              />
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="sm:w-44" aria-label="Filtrar por estado">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos</SelectItem>
                <SelectItem value="publicado">Publicados</SelectItem>
                <SelectItem value="borrador">Borradores</SelectItem>
                <SelectItem value="destacados">Destacados</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {articlesQ.isLoading ? (
            <div className="grid gap-3 sm:grid-cols-2" aria-busy="true">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36 w-full rounded-xl" />)}
            </div>
          ) : articlesQ.isError ? (
            <EmptyState
              icon={<BookOpen aria-hidden="true" />}
              title="No se pudo cargar la base de conocimiento"
              description={articlesQ.error instanceof Error ? articlesQ.error.message : "Error desconocido"}
            />
          ) : articles.length === 0 ? (
            <EmptyState
              icon={<BookOpen aria-hidden="true" />}
              title={q || categoryId !== TOTAL_ALL ? "Sin resultados" : "Aún no hay artículos"}
              description={
                q || categoryId !== TOTAL_ALL
                  ? "Prueba con otro término de búsqueda o cambia los filtros."
                  : "Crea el primer artículo de la base de conocimiento para el portal."
              }
              action={
                <Button variant="outline" size="sm" onClick={() => { setEditing(null); setEditorOpen(true); }}>
                  <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo artículo
                </Button>
              }
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {articles.map((a) => (
                <ArticleCard
                  key={a.id}
                  article={a}
                  onEdit={() => { setEditing(a); setEditorOpen(true); }}
                  onDelete={() => setDeleteTarget(a)}
                  onToggleFeatured={() => toggleFeatured(a)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* ---- Editor de artículo ---- */}
      <ArticleEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        article={editing}
        categories={categories}
      />

      {/* ---- Formulario de categoría ---- */}
      <CategoryFormDialog
        open={catFormOpen}
        onOpenChange={setCatFormOpen}
        category={editingCat}
      />

      {/* ---- Confirmaciones ---- */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar el artículo?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará «{deleteTarget?.title}». Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-nx-danger text-white hover:bg-nx-danger/90"
              onClick={() => deleteTarget && removeMut.mutate(deleteTarget.id)}
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteCatTarget} onOpenChange={(o) => !o && setDeleteCatTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar la categoría?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará «{deleteCatTarget?.name}» y sus artículos asociados. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-nx-danger text-white hover:bg-nx-danger/90"
              onClick={() => deleteCatTarget && removeCatMut.mutate(deleteCatTarget.id)}
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ==================== Piezas ====================

function CategoryButton({ active, name, icon, count, onClick, onEdit, onDelete }: {
  active: boolean;
  name: string;
  icon?: string | null;
  count: number;
  onClick: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  return (
    <div
      className={cn(
        "group relative flex min-h-9 items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
        active ? "bg-primary/10 font-medium text-primary" : "hover:bg-muted"
      )}
    >
      <button onClick={onClick} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-current={active ? "true" : undefined}>
        {icon ? <span aria-hidden="true">{icon}</span> : <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <span className="truncate">{name}</span>
      </button>
      <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-[11px] tabular-nums">{count}</Badge>
      {onEdit && (
        <button
          onClick={onEdit} aria-label={`Editar categoría ${name}`}
          className="flex size-9 shrink-0 items-center justify-center rounded text-muted-foreground transition-opacity hover:bg-background hover:text-foreground focus-visible:opacity-100 sm:size-6 sm:opacity-0 sm:group-hover:opacity-100"
        >
          <Pencil className="h-3 w-3" aria-hidden="true" />
        </button>
      )}
      {onDelete && (
        <button
          onClick={onDelete} aria-label={`Eliminar categoría ${name}`}
          className="flex size-9 shrink-0 items-center justify-center rounded text-muted-foreground transition-opacity hover:bg-background hover:text-nx-danger focus-visible:opacity-100 sm:size-6 sm:opacity-0 sm:group-hover:opacity-100"
        >
          <Trash2 className="h-3 w-3" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function ArticleCard({ article, onEdit, onDelete, onToggleFeatured }: {
  article: KbArticle;
  onEdit: () => void;
  onDelete: () => void;
  onToggleFeatured: () => void;
}) {
  return (
    <article className="flex flex-col rounded-xl border bg-card p-4 shadow-sm transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {article.category && (
            <Badge variant="outline" className="max-w-40 truncate border-primary/25 bg-primary/5 text-primary">
              <FolderOpen className="mr-1 h-3 w-3" aria-hidden="true" />
              {article.category.name}
            </Badge>
          )}
          <Badge variant="outline" className={kbStatusTone[article.status] ?? ""}>
            {article.status === "publicado" ? "Publicado" : "Borrador"}
          </Badge>
        </div>
        <button
          onClick={onToggleFeatured}
          aria-label={article.featured ? "Quitar de destacados" : "Destacar artículo"}
          aria-pressed={article.featured}
          title={article.featured ? "Quitar de destacados" : "Destacar artículo"}
          className={cn(
            "shrink-0 rounded-md p-1 transition-colors",
            article.featured
              ? "text-amber-500 hover:bg-amber-500/10"
              : "text-muted-foreground/40 hover:bg-muted hover:text-amber-500"
          )}
        >
          <Star className={cn("h-4 w-4", article.featured && "fill-amber-400")} aria-hidden="true" />
        </button>
      </div>
      <h3 className="mt-2 line-clamp-2 font-semibold leading-snug">{article.title}</h3>
      {article.summary && (
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{article.summary}</p>
      )}
      <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          {article.views} {article.views === 1 ? "vista" : "vistas"}
          <span aria-hidden="true">·</span>
          {fmtDateTime(article.updatedAt)}
        </span>
        <span className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="size-9 sm:size-7" onClick={onEdit} aria-label={`Editar ${article.title}`}>
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon" className="size-9 text-muted-foreground hover:text-nx-danger sm:size-7" onClick={onDelete} aria-label={`Eliminar ${article.title}`}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </span>
      </div>
    </article>
  );
}

// ==================== Editor de artículo ====================

function ArticleEditorDialog({ open, onOpenChange, article, categories }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  article: KbArticle | null;
  categories: KbCategory[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{article ? `Editar artículo` : "Nuevo artículo"}</DialogTitle>
          <DialogDescription>
            {article
              ? "Actualiza el contenido. Los cambios se reflejan de inmediato en el portal si está publicado."
              : "Redacta un artículo para la base de conocimiento del portal del cliente."}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <ArticleEditorFields
            key={article?.id ?? "nuevo"}
            article={article}
            categories={categories}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ArticleEditorFields({ article, categories, onDone }: {
  article: KbArticle | null;
  categories: KbCategory[];
  onDone: () => void;
}) {
  const [title, setTitle] = useState(article?.title ?? "");
  const [summary, setSummary] = useState(article?.summary ?? "");
  const [body, setBody] = useState(article?.body ?? "");
  const [categoryId, setCategoryId] = useState(article?.categoryId ?? NONE);
  const [status, setStatus] = useState(article?.status ?? "borrador");
  const [featured, setFeatured] = useState(article?.featured ?? false);
  const [tags, setTags] = useState(article?.tags ?? "");
  const [preview, setPreview] = useState(false);

  const valid = title.trim().length >= 5 && body.trim().length >= 10;

  const create = useCreate<Record<string, unknown>>("/api/kb/articles", ["kb-articles"], {
    onSuccessMessage: "Artículo creado",
    onDone,
  });
  const update = useUpdate<Record<string, unknown>>("/api/kb/articles", ["kb-articles"], {
    onSuccessMessage: "Artículo actualizado",
    onDone,
  });
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || pending) return;
    const payload = {
      title: title.trim(),
      summary: summary.trim() || null,
      body: body.trim(),
      categoryId: categoryId === NONE ? null : categoryId,
      status,
      featured,
      tags: tags.trim() || null,
    };
    if (article) update.mutate({ id: article.id, ...payload });
    else create.mutate(payload);
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="kb-title">Título *</Label>
            <Input
              id="kb-title" value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="¿Cómo restablezco mi contraseña?" maxLength={140} required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="kb-summary">Resumen</Label>
            <Input
              id="kb-summary" value={summary} onChange={(e) => setSummary(e.target.value)}
              placeholder="Una línea que describa el artículo (se muestra en listados)" maxLength={200}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="kb-category">Categoría</Label>
              <Select value={categoryId} onValueChange={setCategoryId}>
                <SelectTrigger id="kb-category">
                  <SelectValue placeholder="Sin categoría" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sin categoría</SelectItem>
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="kb-status">Estado</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger id="kb-status">
                  <SelectValue placeholder="Estado" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="borrador">Borrador</SelectItem>
                  <SelectItem value="publicado">Publicado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="kb-tags">Etiquetas</Label>
              <Input
                id="kb-tags" value={tags} onChange={(e) => setTags(e.target.value)}
                placeholder="correo,contraseña" maxLength={200}
              />
              <p className="text-[11px] text-muted-foreground">Separadas por comas.</p>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2">
            <div className="flex items-center gap-2">
              <Switch id="kb-featured" checked={featured} onCheckedChange={setFeatured} />
              <Label htmlFor="kb-featured" className="cursor-pointer">
                Destacado
                <span className="ml-1 text-xs font-normal text-muted-foreground">(se muestra arriba en el portal)</span>
              </Label>
            </div>
            <Button
              type="button" variant={preview ? "default" : "outline"} size="sm"
              onClick={() => setPreview((p) => !p)}
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              {preview ? "Editar" : "Vista previa"}
            </Button>
          </div>

          {preview ? (
            <div className="min-h-56 rounded-lg border bg-background p-4">
              <h2 className="text-lg font-bold tracking-tight">{title || "Sin título"}</h2>
              {summary && <p className="mt-1 text-sm text-muted-foreground">{summary}</p>}
              <div className="mt-3 prose prose-sm dark:prose-invert max-w-none">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{body || "_(sin contenido)_"}</ReactMarkdown>
              </div>
            </div>
          ) : (
            <div className="grid gap-2">
              <Label htmlFor="kb-body">Contenido *</Label>
              <MarkdownEditor
                id="kb-body" value={body} onChange={setBody}
                placeholder={"# Título de sección\n\nPárrafo con **negrita** y [enlace](https://ejemplo.com)\n\n- Paso uno\n- Paso dos"}
              />
              <p className="text-[11px] text-muted-foreground">
                Markdown simple: # títulos · **negrita** · *cursiva* · listas con - · [enlaces](url) · &gt; citas
              </p>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
              <X className="h-4 w-4" aria-hidden="true" /> Cancelar
            </Button>
            <Button type="submit" disabled={!valid || pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {article ? "Guardar cambios" : "Crear artículo"}
            </Button>
          </DialogFooter>
        </form>
  );
}

// ==================== Formulario de categoría ====================

function CategoryFormDialog({ open, onOpenChange, category }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  category: KbCategory | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{category ? "Editar categoría" : "Nueva categoría"}</DialogTitle>
          <DialogDescription>
            Agrupa artículos temáticos para el centro de ayuda del portal.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <CategoryFormFields
            key={category?.id ?? "nueva"}
            category={category}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CategoryFormFields({ category, onDone }: {
  category: KbCategory | null;
  onDone: () => void;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [description, setDescription] = useState(category?.description ?? "");
  const [icon, setIcon] = useState(category?.icon ?? "");
  const [isPublic, setIsPublic] = useState(category?.isPublic ?? true);

  const valid = name.trim().length >= 3;

  const create = useCreate<Record<string, unknown>>("/api/kb/categories", ["kb-categories"], {
    onSuccessMessage: "Categoría creada",
    onDone,
  });
  const update = useUpdate<Record<string, unknown>>("/api/kb/categories", ["kb-categories"], {
    onSuccessMessage: "Categoría actualizada",
    onDone,
  });
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || pending) return;
    const payload = {
      name: name.trim(),
      description: description.trim() || null,
      icon: icon.trim() || null,
      isPublic,
    };
    if (category) update.mutate({ id: category.id, ...payload });
    else create.mutate(payload);
  };

  return (
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="cat-name">Nombre *</Label>
            <Input
              id="cat-name" value={name} onChange={(e) => setName(e.target.value)}
              placeholder="Correo electrónico" maxLength={80} required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cat-desc">Descripción</Label>
            <Input
              id="cat-desc" value={description} onChange={(e) => setDescription(e.target.value)}
              placeholder="Configuración de buzones y Outlook" maxLength={200}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="cat-icon">Icono (emoji)</Label>
              <Input
                id="cat-icon" value={icon} onChange={(e) => setIcon(e.target.value)}
                placeholder="📧" maxLength={8}
              />
            </div>
            <div className="flex items-center gap-2 self-end pb-1">
              <Switch id="cat-public" checked={isPublic} onCheckedChange={setIsPublic} />
              <Label htmlFor="cat-public" className="cursor-pointer">Visible en el portal</Label>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!valid || pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {category ? "Guardar" : "Crear categoría"}
            </Button>
          </DialogFooter>
        </form>
  );
}
