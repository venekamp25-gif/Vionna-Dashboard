import type { Metadata } from "next";
import { PaypalTrackingWorkbench } from "@/components/paypal-tracking/PaypalTrackingWorkbench";

export const metadata: Metadata = {
  title: "PayPal-tracking",
};

/** Full-screen overview of the PayPal-tracking coupling (the TrackiPal
 *  replacement on the droplet). Like /spy-shield and /cogs it lives outside
 *  /fashion and /home-decor and has no layout.tsx of its own: it mounts neither
 *  portal's providers. */
export default function PaypalTrackingPage() {
  return <PaypalTrackingWorkbench />;
}
