import { Navigate, Route, Routes } from "react-router-dom";

import { AboutPage } from "@/pages/AboutPage";
import { AccountPage } from "@/pages/AccountPage";
import { BlogPage } from "@/pages/BlogPage";
import { BlogPostPage } from "@/pages/BlogPostPage";
import { CategoryPage } from "@/pages/CategoryPage";
import { ContactPage } from "@/pages/ContactPage";
import { DeleteAccountPage } from "@/pages/DeleteAccountPage";
import { FaqsPage } from "@/pages/FaqsPage";
import { HelpPage } from "@/pages/HelpPage";
import { HomePageRoute } from "@/pages/HomePageRoute";
import { LoginPage } from "@/pages/LoginPage";
import { PrivacyPolicyPage } from "@/pages/PrivacyPolicyPage";
import { ProductDetailPage } from "@/pages/ProductDetailPage";
import { ProductsPage } from "@/pages/ProductsPage";
import { RefundPolicyPage } from "@/pages/RefundPolicyPage";
import { ShippingPolicyPage } from "@/pages/ShippingPolicyPage";
import { SubscriptionPage } from "@/pages/SubscriptionPage";
import { TermsPage } from "@/pages/TermsPage";
import { TrackOrderPage } from "@/pages/TrackOrderPage";
import { OpenCustomerApp } from "@/components/OpenCustomerApp";
import { ScrollToTop } from "@/components/ScrollToTop";
import { isPhone } from "@/lib/mobile-app";

export default function App() {
  return (
    <>
    <ScrollToTop />
    <Routes>
      <Route path="/" element={<HomePageRoute />} />
      <Route path="/products" element={<ProductsPage />} />
      <Route path="/products/:id" element={<ProductDetailPage />} />
      <Route path="/category/:id" element={<CategoryPage />} />
      <Route path="/about" element={<AboutPage />} />
      <Route path="/subscription" element={<SubscriptionPage />} />
      {/* No trial packs or combos on sale yet: old links land on the shop. */}
      <Route path="/trial-packs" element={<Navigate to="/products" replace />} />
      <Route path="/combo-savers" element={<Navigate to="/products" replace />} />
      <Route path="/faqs" element={<FaqsPage />} />
      <Route path="/contact" element={<ContactPage />} />
      <Route path="/blog" element={<BlogPage />} />
      <Route path="/blog/:slug" element={<BlogPostPage />} />
      <Route path="/track-order" element={<TrackOrderPage />} />
      <Route path="/login" element={isPhone() ? <OpenCustomerApp /> : <LoginPage />} />
      <Route path="/account" element={isPhone() ? <OpenCustomerApp /> : <AccountPage />} />
      <Route path="/app" element={<OpenCustomerApp />} />
      <Route path="/help" element={<HelpPage />} />
      <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
      <Route path="/delete-account" element={<DeleteAccountPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/refund-policy" element={<RefundPolicyPage />} />
      <Route path="/shipping-policy" element={<ShippingPolicyPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}
