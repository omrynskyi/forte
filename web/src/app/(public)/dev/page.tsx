import { DevSwitcher } from "@/features/auth/dev-switcher";

export const metadata = { title: "Dev sign-in switcher" };

export default function PublicDevPage() {
  return <DevSwitcher />;
}
