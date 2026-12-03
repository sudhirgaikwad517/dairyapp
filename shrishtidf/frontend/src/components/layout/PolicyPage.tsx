import { ContentCard, MarkdownText } from "@/components/layout/ContentCard";
import { PageHero } from "@/components/layout/PageHero";
import { SiteShell } from "@/components/layout/SiteShell";
import { formatUpdatedAt, useContentPage } from "@/hooks/use-content-page";

/** A policy page whose text is edited in Admin → About Us & Policies. */
export function PolicyPage({ slug, title, fallback }: { slug: string; title: string; fallback: string }) {
  const page = useContentPage(slug, { title, content: fallback });
  return (
    <SiteShell>
      <PageHero title={page.title} subtitle={formatUpdatedAt(page.updatedAt)} />
      <div className="mx-auto max-w-3xl px-4 py-12">
        <ContentCard>
          <MarkdownText text={page.content} />
        </ContentCard>
      </div>
    </SiteShell>
  );
}
