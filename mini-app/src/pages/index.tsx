import { Page } from "zmp-ui";

import MappingScreen from "@/components/MappingScreen";
import PaymentScreen from "@/components/PaymentScreen";
import { useAuthAndMember } from "@/hook/useAuthAndMember";

function HomePage() {
  const {
    currentMember,
    previewMember,
    memberRow,
    currentUserId,
    isMapped,
    availableNames,
    loading,
    sheetName,
    refreshData,
    mapMember,
    resetPreview,
    error,
  } = useAuthAndMember();

  if (loading) {
    return (
      <Page className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <p className="text-slate-600">Đang tải thông tin thanh toán...</p>
      </Page>
    );
  }

  if (error && !isMapped && availableNames.length === 0) {
    return (
      <Page className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <section className="w-full max-w-md rounded-2xl border border-red-200 bg-red-50 p-5 text-center">
          <p className="font-medium text-red-800">Không thể tải dữ liệu</p>
          <p className="mt-2 text-sm text-red-700">{error}</p>
          <button
            type="button"
            className="mt-4 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white"
            onClick={() => window.location.reload()}
          >
            Thử lại
          </button>
        </section>
      </Page>
    );
  }

  if (!isMapped && !previewMember) {
    return (
      <MappingScreen
        names={availableNames}
        loading={loading}
        error={error}
        onConfirm={mapMember}
      />
    );
  }

  return (
    <PaymentScreen
      currentUserId={currentUserId}
      sheetName={sheetName || ""}
      row={memberRow}
      isPreview={!isMapped}
      onSelectAnother={resetPreview}
      onRefresh={refreshData}
      member={isMapped ? currentMember : previewMember}
    />
  );
}

export default HomePage;
