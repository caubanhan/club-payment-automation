import { useState } from "react";

const BANK_ID = import.meta.env.VITE_BANK_ID || "";
const STK = import.meta.env.VITE_BANK_ACCOUNT_NO || "";
const ACCOUNT_NAME = import.meta.env.VITE_BANK_ACCOUNT_NAME || "";

function PaymentScreen({
  member,
  currentUserId,
  sheetName,
  row,
  isPreview,
  onSelectAnother,
  onRefresh,
}) {
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    await onRefresh();
    setRefreshing(false);
  };

  if (!member) {    
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <section className="w-full max-w-md rounded-2xl border border-amber-200 bg-amber-50 p-5 text-center">
          <p className="text-slate-700">Chưa tìm thấy tên của bạn trong danh sách thành viên.</p>
          <p className="mt-3 text-sm text-slate-600">ID Zalo hiện tại của bạn:</p>
          <p className="mt-1 break-all rounded bg-white px-3 py-2 font-mono text-sm text-slate-900">
            {currentUserId || "Không lấy được ID"}
          </p>
        </section>
      </main>
    );
  }

  if (member.isPaid) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <section className="w-full max-w-md rounded-2xl border border-green-200 bg-green-50 p-6 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-green-500 text-3xl text-white">
            ✓
          </div>
          <h1 className="text-xl font-bold text-green-800">
            Thanh toán thành công!
          </h1>
          <p className="mt-2 text-green-700">
            Cảm ơn {member.name}! Hệ thống đã xác nhận khoản thu ngày {sheetName}.
          </p>
          <button
            type="button"
            className="mt-5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white"
            onClick={onSelectAnother}
          >
            Về trang chọn tên
          </button>
        </section>
      </main>
    );
  }

  const memberReference = row !== null && row !== undefined ? `R${row}` : member.name;
  const memo = `DH${currentUserId || member.userId} ${sheetName} ${memberReference}`;
  const qrUrl = `https://img.vietqr.io/image/${BANK_ID}-${STK}-compact2.png?amount=${member.amount}&addInfo=${encodeURIComponent(memo)}&accountName=${encodeURIComponent(ACCOUNT_NAME)}`;

  return (
    <main className="min-h-screen bg-slate-50 p-4">
      <section className="mx-auto w-full max-w-md rounded-2xl bg-white p-5 shadow-md">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-xl font-bold text-slate-900">{member.name}</h1>
          <span className="shrink-0 rounded-full bg-orange-100 px-3 py-1 text-sm font-medium text-orange-700">
            Chờ thanh toán
          </span>
        </div>

        <p className="mt-5 text-sm text-slate-500">Số tiền cần thanh toán</p>
        <p className="mt-1 text-3xl font-bold text-slate-900">
          {Number(member.amount).toLocaleString("vi-VN")} đồng
        </p>

        <dl className="mt-5 grid grid-cols-2 gap-3 rounded-lg bg-slate-100 p-3 text-sm">
          <div>
            <dt className="text-slate-500">Số giờ</dt>
            <dd className="mt-1 font-semibold text-slate-900">{member.hours} giờ</dd>
          </div>
          <div>
            <dt className="text-slate-500">Điểm danh</dt>
            <dd className={`mt-1 font-semibold ${member.attendance ? "text-green-700" : "text-red-700"}`}>
              {member.attendance ? "Đã điểm danh" : "Chưa điểm danh"}
            </dd>
          </div>
          {member.note && (
            <div className="col-span-2 border-t border-slate-200 pt-3">
              <dt className="text-slate-500">Ghi chú</dt>
              <dd className="mt-1 text-slate-700">{member.note}</dd>
            </div>
          )}
        </dl>

        <img
          className="mx-auto mt-5 w-full max-w-xs rounded-lg"
          src={qrUrl}
          alt={`Mã QR thanh toán cho ${member.name}`}
        />

        <p className="mt-4 text-center text-sm text-slate-600">
          Nội dung CK: <strong className="text-slate-900">{memo}</strong>
        </p>

        <p className="mt-4 rounded-lg bg-slate-100 p-3 text-center text-sm leading-5 text-slate-600">
          Chụp màn hình hoặc nhấn giữ ảnh để Quét bằng App Bank / ZaloPay. Trang
          sẽ cập nhật sau khi hệ thống nhận được tiền.
        </p>

        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            className="w-full rounded-lg border border-blue-200 px-4 py-2 text-sm font-semibold text-blue-700 disabled:text-slate-400"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
          >
            {refreshing ? "Đang kiểm tra..." : "Kiểm tra lại trạng thái"}
          </button>
          {isPreview && (
            <button
              type="button"
              className="w-full rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700"
              onClick={onSelectAnother}
            >
              Không phải tôi? Chọn lại tên
            </button>
          )}
        </div>
      </section>
    </main>
  );
}

export default PaymentScreen;
