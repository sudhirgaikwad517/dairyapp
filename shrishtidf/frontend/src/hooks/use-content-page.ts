import { useEffect, useState } from "react";

export type ContentPage = { title: string; content: string; updatedAt: string | null };

/**
 * An admin-editable page (Admin → About Us & Policies), read from
 * /api/v1/content-pages/{slug}. Shows `fallback` until it loads, and keeps it
 * if the page is missing or switched off.
 */
export function useContentPage(slug: string, fallback: Omit<ContentPage, "updatedAt">): ContentPage {
  const [page, setPage] = useState<ContentPage>({ ...fallback, updatedAt: null });

  useEffect(() => {
    let active = true;
    fetch(`/api/v1/content-pages/${encodeURIComponent(slug)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const data = json?.data;
        if (!active || !data?.content?.trim()) return;
        setPage({ title: data.title || fallback.title, content: data.content, updatedAt: data.updatedAt ?? null });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  return page;
}

export function formatUpdatedAt(updatedAt: string | null): string | undefined {
  if (!updatedAt) return undefined;
  const date = new Date(updatedAt.endsWith("Z") || updatedAt.includes("+") ? updatedAt : `${updatedAt}Z`);
  if (Number.isNaN(date.getTime())) return undefined;
  return `Last updated: ${date.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`;
}
