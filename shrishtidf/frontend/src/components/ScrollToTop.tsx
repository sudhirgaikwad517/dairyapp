import { useEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

/**
 * A new page opens at its top (the browser keeps the old scroll position in a
 * single-page app, so opening a product from low on a page landed at the
 * footer). Back/forward keeps the browser's own restore, and a #hash link
 * scrolls to its section instead.
 */
export function ScrollToTop() {
  const { pathname, search, hash } = useLocation();
  const navigationType = useNavigationType();

  useEffect(() => {
    if (navigationType === "POP") return;
    if (hash) {
      document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
  }, [pathname, search, hash, navigationType]);

  return null;
}
