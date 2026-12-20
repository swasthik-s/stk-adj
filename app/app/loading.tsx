import { AppLoader } from "@/components/app-loader";

export default function Loading() {
  // Match the first boot line so the route loader flows into the app gate
  // without a jump in the text.
  return <AppLoader messages={["Starting the local service…"]} />;
}
