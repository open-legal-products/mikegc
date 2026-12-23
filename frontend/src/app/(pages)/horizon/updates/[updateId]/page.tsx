import { HorizonUpdatePage } from "@/app/components/horizon/HorizonUpdatePage";

export default async function Page({ params }: { params: Promise<{ updateId: string }> }) {
  const { updateId } = await params;
  return <HorizonUpdatePage updateId={updateId} />;
}
