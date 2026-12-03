import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";

import { ContentCard, MarkdownText } from "@/components/layout/ContentCard";
import { PageHero } from "@/components/layout/PageHero";
import { SiteShell } from "@/components/layout/SiteShell";
import { useContentPage } from "@/hooks/use-content-page";
import { ABOUT_US } from "@/lib/page-content";

const SERVICE_AREAS = [
  "Ravet",
  "Punevale",
  "Kiwale",
  "Wakad",
  "Hinjewadi",
  "Pimple Saudagar",
  "Vishal Nagar",
  "Balewadi",
  "Kalewadi",
  "Park Street",
  "Blue Ridge",
  "Chinchwad",
  "Akurdi",
  "Nigdi",
  "Marunji",
  "Magarpatta",
  "Wagholi",
  "Kharadi",
  "Viman Nagar",
];

export function AboutPage() {
  // The story is edited in Admin → About Us & Policies (slug about_us).
  const about = useContentPage("about_us", { title: "About Us", content: ABOUT_US });
  return (
    <SiteShell>
      <PageHero
        eyebrow="About Us"
        title="About Us"
        subtitle="Pure, natural and unadulterated milk — from our farm family to your home."
      />
      <div className="mx-auto max-w-4xl px-4 py-12 space-y-8">
        <ContentCard>
          <MarkdownText text={about.content} />
        </ContentCard>
        <ContentCard>
          <h2 className="font-display text-xl font-bold mb-4 text-foreground">Area we Serve</h2>
          <div className="flex flex-wrap gap-2">
            {SERVICE_AREAS.map((area) => (
              <span
                key={area}
                className="rounded-full bg-primary-soft text-primary text-xs font-semibold px-3 py-1.5"
              >
                {area}
              </span>
            ))}
          </div>
        </ContentCard>
        <div className="grid sm:grid-cols-3 gap-4">
          {[
            "500+ A2 Gir cows",
            "20 farmer families",
            "Pure, natural & unadulterated",
          ].map((item) => (
            <ContentCard key={item}>
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <CheckCircle2 className="h-5 w-5 text-primary shrink-0" />
                {item}
              </div>
            </ContentCard>
          ))}
        </div>
        <div className="text-center">
          <Link
            to="/products"
            className="inline-flex rounded-full bg-primary text-primary-foreground px-6 py-3 text-sm font-semibold hover:bg-primary/90"
          >
            Shop Our Products
          </Link>
        </div>
      </div>
    </SiteShell>
  );
}
