import type { SAppNavAttributes } from "@shopify/app-bridge-react";

declare module "*.css";

// @shopify/app-bridge-react wires up JSX typing for the older `ui-nav-menu`
// element (see its NavMenu component) but not yet for the newer `s-app-nav`
// Polaris web component this app uses for embedded nav. React 19's types
// (see @shopify/polaris-types for the same pattern) augment the JSX
// namespace via `declare module "react"`, not the legacy global namespace.
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "s-app-nav": SAppNavAttributes;
    }
  }
}
