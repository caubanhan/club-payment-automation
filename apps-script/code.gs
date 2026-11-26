/**
 * ============================================================================
 * code.gs - BỘ ĐIỀU HƯỚNG TRUNG TÂM (Router Central)
 * Chứa duy nhất 2 hàm Entry Point HTTP GET và HTTP POST của Web App.
 * ============================================================================
 */

/**
 * Entry Point HTTP GET duy nhất của Google Apps Script Web App
 * @param {Object} e - Event object từ Apps Script
 * @returns {TextOutput} JSON response
 */
function doGet(e) {
  try {
    var authError = authorizeRequest_(e, 'CLIENT_SECRET');
    if (authError) return authError;
    var zaloId = (e && e.parameter && e.parameter.zaloId) ? String(e.parameter.zaloId).trim() : '';

    if (zaloId) {
      return handleAppGet_(zaloId);
    }

    return createJsonResponse({ status: "online", message: "Endpoint active" });
  } catch (error) {
    return createJsonResponse({ success: false, message: error.message || String(error) });
  }
}

/**
 * Entry Point HTTP POST duy nhất của Google Apps Script Web App
 * Phân loại nguồn Webhook/Request: SePay (Gạch nợ) vs App (Tra cứu/Xác nhận học viên)
 * @param {Object} e - Event object từ Apps Script
 * @returns {TextOutput} JSON response
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return createJsonResponse({
        success: false,
        message: 'Dữ liệu POST rỗng hoặc không hợp lệ (Missing postData.contents)'
      });
    }

    var payload = {};
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseError) {
      return createJsonResponse({
        success: false,
        message: 'Lỗi parse JSON payload: ' + parseError.message
      });
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return createJsonResponse({
        success: false,
        message: 'Payload phải là một JSON Object hợp lệ'
      });
    }

    // 1. Kiểm tra payload chứa thông tin SePay
    var isSePay = (
      payload.gateway !== undefined ||
      payload.transferType !== undefined ||
      payload.content !== undefined
    );

    // 2. Kiểm tra payload chứa thông tin tra cứu/xác nhận từ App
    var isApp = (
      payload.rowName !== undefined ||
      payload.zaloId !== undefined
    );

    if (isSePay) {
      var paymentAuthError = authorizeRequest_(e, 'SEPAY_SECRET');
      if (paymentAuthError) return paymentAuthError;
      return doPostPay(payload);
    } else if (isApp) {
      var appAuthError = authorizeRequest_(e, 'CLIENT_SECRET');
      if (appAuthError) return appAuthError;
      return handleAppPost_(payload);
    } else {
      return createJsonResponse({
        success: false,
        message: 'Không nhận diện được nguồn request (Cần chứa thông tin SePay hoặc App)'
      });
    }

  } catch (error) {
    return createJsonResponse({
      success: false,
      message: 'Lỗi Router doPost: ' + (error.message || String(error))
    });
  }
}

/** Chỉ nhận secret qua query do gateway gắn, không nhận từ body. */
function authorizeRequest_(e, propertyName) {
  var props = PropertiesService.getScriptProperties();
  var client = props.getProperty('CLIENT_SECRET');
  var sepay = props.getProperty('SEPAY_SECRET');
  if (!client || !sepay || client === sepay) {
    return createJsonResponse({ success: false, statusCode: 503, message: 'Chưa cấu hình hai secret riêng biệt trong Script Properties.' });
  }
  var key = propertyName === 'SEPAY_SECRET' ? 'sepay_secret' : 'client_secret';
  var expected = propertyName === 'SEPAY_SECRET' ? sepay : client;
  var received = e && e.parameter && e.parameter[key];
  if (typeof received !== 'string' || received !== expected) {
    return createJsonResponse({ success: false, statusCode: 401, message: 'Unauthorized' });
  }
  return null;
}
