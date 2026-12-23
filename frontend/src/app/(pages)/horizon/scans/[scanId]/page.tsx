import { HorizonScanPage } from "@/app/components/horizon/HorizonScanPage";

export default async function Page({ params }: { params: Promise<{ scanId: string }> }) {
  const { scanId } = await params;
  return <HorizonScanPage scanId={scanId} />;
}
