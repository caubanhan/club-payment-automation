/** Cloudflare gateway: xác thực theo thao tác và chuyển tiếp sang Apps Script.
 * Chưa có rate limiting; secret phía frontend không xác thực danh tính người dùng.
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, x-client-secret, x-sepay-secret",
  "Access-Control-Max-Age": "86400",
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

export default {
  async fetch(request, env, ctx) {
    // 1. Xử lý Preflight CORS (OPTIONS)
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: CORS_HEADERS,
      });
    }

    const url = new URL(request.url);

    // 2. Health check endpoint (không gọi sang Google, không tốn quota)
    if (url.pathname === "/health" || url.pathname === "/ping") {
      return jsonResponse({
        status: "online",
        gateway: "USBC Cloudflare Edge Protection",
        timestamp: new Date().toISOString(),
      });
    }

    if (!["GET", "POST"].includes(request.method)) {
      return jsonResponse({ success: false, message: "Method not allowed" }, 405);
    }
    const { GOOGLE_SCRIPT_URL: gasUrl, SEPAY_SECRET: sepaySecret, CLIENT_SECRET: clientSecret } = env;
    if (!gasUrl || !sepaySecret || !clientSecret || sepaySecret === clientSecret) {
      return jsonResponse({ success: false, message: "Gateway secrets are missing or invalid" }, 503);
    }

    // Đọc các giá trị xác thực từ Headers và Query
    const authHeader = request.headers.get("Authorization") || "";
    const xSepaySecret = request.headers.get("x-sepay-secret") || "";
    const xClientSecret = request.headers.get("x-client-secret") || "";
    const querySecret = url.searchParams.get("secret") || "";
    const querySepaySecret = url.searchParams.get("sepay_secret") || "";
    const queryClientSecret = url.searchParams.get("client_secret") || "";

    let isAuthorized = false;
    let callerType = "unknown";

    // Kiểm tra SePay Secret:
    // Hỗ trợ dạng chuẩn SePay: Header "Authorization: Apikey <KEY>", hoặc "x-sepay-secret", hoặc ?sepay_secret=<KEY> / ?secret=<KEY>
    const isSepay = Boolean(
      sepaySecret &&
        (authHeader === `Apikey ${sepaySecret}` ||
          authHeader === sepaySecret ||
          xSepaySecret === sepaySecret ||
          querySepaySecret === sepaySecret ||
          querySecret === sepaySecret)
    );

    // Kiểm tra Client Secret:
    // Hỗ trợ dạng: Header "x-client-secret", hoặc "Authorization: Bearer <KEY>", hoặc ?client_secret=<KEY>
    const isClient = Boolean(
      clientSecret &&
        (xClientSecret === clientSecret ||
          authHeader === `Bearer ${clientSecret}` ||
          queryClientSecret === clientSecret ||
          querySecret === clientSecret)
    );

    if (isSepay) {
      isAuthorized = true;
      callerType = "sepay_webhook";
    } else if (isClient) {
      isAuthorized = true;
      callerType = "client_frontend";
    }

    // ❌ NẾU THIẾU HOẶC SAI SECRET: CHẶN NGAY TẠI CLOUDFLARE EDGE
    if (!isAuthorized) {
      return jsonResponse(
        {
          success: false,
          message: "401 Unauthorized: Invalid or missing Secret Key. Request rejected by Gateway.",
        },
        401
      );
    }

    let body;
    if (request.method === "POST") {
      try {
        body = JSON.parse(await request.text());
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
      } catch {
        return jsonResponse({ success: false, message: "Invalid JSON object" }, 400);
      }
      const isPayment = ["gateway", "transferType", "content"].some(key => key in body);
      if ((callerType === "sepay_webhook") !== isPayment) {
        return jsonResponse({ success: false, message: "Secret does not authorize this operation" }, 403);
      }
      // Không cho payload của người gọi mang khóa xác thực sang Apps Script.
      delete body.secret;
      delete body.client_secret;
      delete body.sepay_secret;
    } else if (callerType !== "client_frontend") {
      return jsonResponse({ success: false, message: "Client secret required for GET" }, 403);
    }

    // 4. CHUYỂN TIẾP (PROXY) AN TOÀN SANG GOOGLE APPS SCRIPT
    try {
      // Xây dựng URL đích kèm theo query params (loại bỏ các query param secret do client tự gửi lên)
      const targetUrl = new URL(gasUrl);
      for (const [key, val] of url.searchParams.entries()) {
        if (key !== "secret" && key !== "client_secret" && key !== "sepay_secret") {
          targetUrl.searchParams.set(key, val);
        }
      }

      // Đính kèm Secret tương ứng vào URL chuyển tiếp để Google Apps Script xác thực lớp thứ 2
      if (callerType === "sepay_webhook") {
        targetUrl.searchParams.set("sepay_secret", sepaySecret);
      } else if (callerType === "client_frontend") {
        targetUrl.searchParams.set("client_secret", clientSecret);
      }

      const fetchOptions = {
        method: request.method,
        headers: {
          "Content-Type": request.headers.get("Content-Type") || "application/json",
          "User-Agent": `USBC-Gateway/${callerType}`,
        },
        redirect: "follow", // Tự động theo dõi chuyển hướng 302 của Google Apps Script
      };

      if (request.method === "POST" || request.method === "PUT") {
        fetchOptions.body = JSON.stringify(body);
      }

      const response = await fetch(targetUrl.toString(), fetchOptions);
      const responseBody = await response.text();

      let result;
      try {
        result = JSON.parse(responseBody);
        if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error();
      } catch {
        return jsonResponse({ success: false, message: "Invalid Apps Script response" }, 502);
      }
      // Apps Script ContentService trả lỗi nghiệp vụ trong JSON với HTTP 200.
      const status = !response.ok ? response.status : result.success === false
        ? (Number.isInteger(result.statusCode) && result.statusCode >= 400 && result.statusCode <= 599
          ? result.statusCode : 422)
        : 200;
      return jsonResponse(result, status);
    } catch (error) {
      return jsonResponse(
        {
          success: false,
          message: "Gateway Forwarding Error: " + (error.message || String(error)),
        },
        502
      );
    }
  },
};
