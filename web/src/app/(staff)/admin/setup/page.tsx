import { SetupWizard } from "@/features/setup/setup-wizard";

export const metadata = { title: "Company setup" };

// C-02: the same wizard inside the staff shell, for an Admin reviewing or finishing setup.
export default function StaffAdminSetupPage() {
  return <SetupWizard variant="staff" />;
}
