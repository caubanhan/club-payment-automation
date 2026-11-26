import { useCallback, useEffect, useRef, useState } from "react";
import { getUserInfo } from "zmp-sdk";

export interface Member {
  userId: string;
  name: string;
  hours: number;
  amount: number;
  attendance: boolean;
  isPaid: boolean;
  note: string;
}

interface ApiResponse {
  success: boolean;
  isMapped?: boolean;
  row?: number;
  sheetName?: string;
  member?: Member | null;
  availableNames?: string[];
  message?: string;
}

interface UserInfoResponse {
  userInfo: {
    id: string;
  };
}

const API_URL =
  import.meta.env.VITE_APPS_SCRIPT_URL || import.meta.env.VITE_API_URL || "";

export function useAuthAndMember() {
  const [currentMember, setCurrentMember] = useState<Member | null>(null);
  const [previewMember, setPreviewMember] = useState<Member | null>(null);
  const [memberRow, setMemberRow] = useState<number | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [isMapped, setIsMapped] = useState(false);
  const [availableNames, setAvailableNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [sheetName, setSheetName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestInFlight = useRef(false);

  const applyResponse = useCallback((payload: ApiResponse, isPreview = false) => {
    if (!payload.success) {
      throw new Error(payload.message || "Không thể tải dữ liệu thành viên.");
    }

    const mapped = payload.isMapped ?? Boolean(payload.member);
    setIsMapped(mapped);
    if (mapped) {
      setCurrentMember(payload.member || null);
      setPreviewMember(null);
      setMemberRow(payload.row ?? null);
    } else if (isPreview) {
      setCurrentMember(null);
      setPreviewMember(payload.member || null);
      setMemberRow(payload.row ?? null);
    }
    if (mapped) {
      setAvailableNames([]);
    } else if (payload.availableNames) {
      setAvailableNames(payload.availableNames);
    }
    setSheetName(payload.sheetName || null);
  }, []);

  const fetchMember = useCallback(
    async (userId: string, silent = false) => {
      if (requestInFlight.current) {
        return;
      }

      requestInFlight.current = true;
      if (!silent) {
        setLoading(true);
      }
      setError(null);

      try {
        const url = `${API_URL}?zaloId=${encodeURIComponent(userId)}`;
        const response = await fetch(url, {
          method: "GET",
          redirect: "follow",
        });

        if (!response.ok) {
          throw new Error(`API trả về lỗi HTTP ${response.status}.`);
        }

        applyResponse((await response.json()) as ApiResponse);
      } catch (requestError) {
        setError(
          requestError instanceof Error
            ? requestError.message
            : "Đã xảy ra lỗi khi xác thực thành viên.",
        );
      } finally {
        requestInFlight.current = false;
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [applyResponse],
  );

  const refreshData = useCallback(async () => {
    if (currentUserId) {
      await fetchMember(currentUserId, true);
    }
  }, [currentUserId, fetchMember]);

  const mapMember = useCallback(
    async (rowName: string) => {
      if (!currentUserId || !rowName) {
        throw new Error("Thiếu thông tin tài khoản hoặc tên thành viên.");
      }

      setLoading(true);
      setError(null);

      try {
        const response = await fetch(API_URL, {
          method: "POST",
          redirect: "follow",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ zaloId: currentUserId, rowName }),
        });

        if (!response.ok) {
          throw new Error(`API trả về lỗi HTTP ${response.status}.`);
        }

        const payload = (await response.json()) as ApiResponse;
        if (payload.isMapped && !payload.member) {
          await fetchMember(currentUserId);
        } else {
          applyResponse(payload, true);
        }
      } catch (requestError) {
        const message =
          requestError instanceof Error
            ? requestError.message
            : "Không thể liên kết tên thành viên.";
        setError(message);
      } finally {
        setLoading(false);
      }
    },
    [applyResponse, currentUserId, fetchMember],
  );

  useEffect(() => {
    let active = true;

    const initialize = async () => {
      try {
        const { userInfo } = (await getUserInfo({})) as UserInfoResponse;
        const effectiveUserId = userInfo.id;

        if (active) {
          setCurrentUserId(effectiveUserId);
          await fetchMember(effectiveUserId);
        }
      } catch (requestError) {
        if (active) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : "Không thể lấy thông tin người dùng Zalo.",
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void initialize();
    return () => {
      active = false;
    };
  }, [fetchMember]);

  useEffect(() => {
    if (!currentUserId || !isMapped || !currentMember || currentMember.isPaid) {
      return undefined;
    }

    const intervalId = window.setInterval(() => {
      void refreshData();
    }, 10000);

    return () => window.clearInterval(intervalId);
  }, [currentMember, currentUserId, isMapped, refreshData]);

  const resetPreview = useCallback(() => {
    setIsMapped(false);
    setCurrentMember(null);
    setPreviewMember(null);
    setMemberRow(null);
    setError(null);
  }, []);

  return {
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
  };
}
