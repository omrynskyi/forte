import { SetupWizard } from "@/features/setup/setup-wizard";

export const metadata = { title: "Set up your company" };

// C-02 (Journey 1): a new Admin creates the company, then funding account, pay schedule, invite.
export default function PublicSetupPage() {
  return <SetupWizard variant="public" />;
}
