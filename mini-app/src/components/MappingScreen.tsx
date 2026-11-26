import { useMemo, useState } from "react";

interface MappingScreenProps {
  names: string[];
  loading: boolean;
  error: string | null;
  onConfirm: (name: string) => Promise<void>;
}

function MappingScreen({ names, loading, error, onConfirm }: MappingScreenProps) {
  const [query, setQuery] = useState("");
  const [selectedName, setSelectedName] = useState("");

  const filteredNames = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return names.filter((name) =>
      name.toLocaleLowerCase().includes(normalizedQuery),
    );
  }, [names, query]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (selectedName) {
      await onConfirm(selectedName);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <form
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-md"
        onSubmit={(event) => void handleSubmit(event)}
      >
        <h1 className="text-xl font-bold text-slate-900">Chọn tên của bạn</h1>
        <p className="mt-2 text-sm leading-5 text-slate-600">
          Hãy chọn đúng tên để xem thông tin thanh toán của bạn.
        </p>

        <label className="mt-5 block text-sm font-medium text-slate-700" htmlFor="name-search">
          Tìm kiếm
        </label>
        <input
          id="name-search"
          className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-blue-500"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Nhập tên cần tìm"
        />

        <div className="mt-3 max-h-60 space-y-2 overflow-y-auto">
          {filteredNames.map((name) => (
            <label
              key={name}
              className={`flex cursor-pointer items-center rounded-lg border p-3 text-sm ${
                selectedName === name
                  ? "border-blue-500 bg-blue-50 text-blue-800"
                  : "border-slate-200 text-slate-700"
              }`}
            >
              <input
                className="mr-3"
                type="radio"
                name="member-name"
                value={name}
                checked={selectedName === name}
                onChange={() => setSelectedName(name)}
              />
              {name}
            </label>
          ))}
          {filteredNames.length === 0 && (
            <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-600">
              Không tìm thấy tên phù hợp.
            </p>
          )}
        </div>

        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}

        <button
          type="submit"
          disabled={!selectedName || loading}
          className="mt-5 w-full rounded-lg bg-blue-600 px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          {loading ? "Đang tải thông tin..." : "Xem thông tin thanh toán"}
        </button>
      </form>
    </main>
  );
}

export default MappingScreen;