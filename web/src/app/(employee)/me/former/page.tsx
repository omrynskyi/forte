import { FormerHome } from "@/features/former/former-home";

export const metadata = { title: "Your documents" };

// D-07 owns this page and features/former. The employee shell (D-02) guards it: former employees
// only (anyone else is sent home), no tab bar.
export default function EmployeeMeFormerPage() {
  return <FormerHome />;
}
