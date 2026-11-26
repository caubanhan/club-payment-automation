/**
 * ============================================================================
 * get.gs - LOGIC NGHIỆP VỤ VÀ HÀM BỔ TRỢ (Business Logic & Helpers)
 * ============================================================================
 */

var LIST_STUDENTS_TAB = 'ListStudents';

/**
 * 1. HÀM TẠO PHẢN HỒI JSON THỐNG NHẤT
 * Tránh lỗi chuyển hướng 302 của Google Apps Script
 */
function createJsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 2. HÀM LẤY TAB NGÀY MỚI NHẤT
 * Quét các Sheet tab có tên khớp định dạng DD-MM-YYYY và trả về tab có thời gian mới nhất
 */
function getNewestDateSheet_(spreadsheet) {
  var sheets = spreadsheet.getSheets();
  var newestSheet = null;
  var newestDate = null;

  sheets.forEach(function(sheet) {
    var match = sheet.getName().trim().match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (!match) return;

    var day = Number(match[1]);
    var month = Number(match[2]) - 1;
    var year = Number(match[3]);
    var sheetDate = new Date(year, month, day);

    if (
      sheetDate.getFullYear() === year &&
      sheetDate.getMonth() === month &&
      sheetDate.getDate() === day &&
      (!newestDate || sheetDate > newestDate)
    ) {
      newestDate = sheetDate;
      newestSheet = sheet;
    }
  });

  return newestSheet;
}

/**
 * 3. HÀM NGHIỆP VỤ: TRA CỨU HỌC VIÊN QUA HTTP GET
 * Tra cứu 3 tầng theo zaloId từ App
 */
function handleAppGet_(zaloId) {
  try {
    var cleanZaloId = String(zaloId || '').trim();
    if (!cleanZaloId) {
      return createJsonResponse({ success: false, message: 'Thiếu tham số zaloId' });
    }

    var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    var listSheet = spreadsheet.getSheetByName(LIST_STUDENTS_TAB);
    var newestSheet = getNewestDateSheet_(spreadsheet);

    if (!newestSheet) {
      return createJsonResponse({ success: false, message: 'Không tìm thấy Tab Ngày nào đúng dạng DD-MM-YYYY' });
    }

    var sheetName = newestSheet.getName();
    var dayValues = newestSheet.getDataRange().getDisplayValues();

    // TẦNG 1: Tìm Zalo ID trực tiếp tại Cột A của Tab Ngày mới nhất
    for (var i = 1; i < dayValues.length; i++) {
      var colA_zaloId = String(dayValues[i][0] || '').trim();
      var colB_name = String(dayValues[i][1] || '').trim();

      if (colB_name && colB_name.toLowerCase().indexOf('tổng') === -1 && colA_zaloId === cleanZaloId) {
        return createJsonResponse({
          success: true,
          sheetName: sheetName,
          isMapped: true,
          member: parseMemberRow_(dayValues[i], cleanZaloId)
        });
      }
    }

    // TẦNG 2: Tìm Zalo ID ở Tab ListStudents -> Tự động đồng bộ sang Tab Ngày
    var studentName = findNameByZaloId_(listSheet, cleanZaloId);
    if (studentName) {
      for (var j = 1; j < dayValues.length; j++) {
        var dayName = String(dayValues[j][1] || '').trim();
        if (dayName.toLowerCase() === studentName.toLowerCase()) {
          // Tự động điền Zalo ID vào Cột A tab Ngày
          newestSheet.getRange(j + 1, 1).setValue(cleanZaloId);
          dayValues[j][0] = cleanZaloId;

          return createJsonResponse({
            success: true,
            sheetName: sheetName,
            isMapped: true,
            member: parseMemberRow_(dayValues[j], cleanZaloId)
          });
        }
      }
    }

    // TẦNG 3: Quét các tên chưa có Zalo ID tại Tab Ngày để hiển thị gợi ý
    var availableNames = [];
    for (var k = 1; k < dayValues.length; k++) {
      var name = String(dayValues[k][1] || '').trim();
      var currentZalo = String(dayValues[k][0] || '').trim();

      if (name && !currentZalo && name.toLowerCase().indexOf('tổng') === -1) {
        availableNames.push(name);
      }
    }

    return createJsonResponse({
      success: true,
      sheetName: sheetName,
      isMapped: false,
      member: null,
      availableNames: availableNames
    });

  } catch (error) {
    return createJsonResponse({ success: false, message: error.message || String(error) });
  }
}

/**
 * 4. HÀM NGHIỆP VỤ: XỬ LÝ POST TỪ APP
 * Preview / Xác nhận học viên hoặc nhận Webhook event từ Zalo
 */
function handleAppPost_(payload) {
  try {
    if (!payload || typeof payload !== 'object') {
      return createJsonResponse({ success: false, message: 'Payload không hợp lệ' });
    }

    var zaloId = String(payload.zaloId || '').trim();
    var rowName = String(payload.rowName || '').trim();

    // TH 1: Request Preview / Xác nhận thông tin từ App
    if (zaloId && rowName) {
      var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
      var newestSheet = getNewestDateSheet_(spreadsheet);

      if (!newestSheet) {
        return createJsonResponse({ success: false, message: 'Không tìm thấy Tab Ngày nào đúng dạng DD-MM-YYYY' });
      }

      var dayValues = newestSheet.getDataRange().getDisplayValues();
      var member = null;
      var rowIndex = -1;

      for (var i = 1; i < dayValues.length; i++) {
        var name = String(dayValues[i][1] || '').trim(); // Cột B (Tên)
        if (name.toLowerCase() === rowName.toLowerCase()) {
          rowIndex = i + 1;
          member = parseMemberRow_(dayValues[i], zaloId);
          break;
        }
      }

      if (!member) {
        return createJsonResponse({ success: false, message: 'Không tìm thấy tên trong Tab Ngày mới nhất.' });
      }

      return createJsonResponse({
        success: true,
        sheetName: newestSheet.getName(),
        isMapped: false,
        row: rowIndex,
        member: member
      });
    }

    // TH 2: Webhook sự kiện Zalo OA / App
    if (payload.event_name || payload.oa_id || payload.app_id) {
      return createJsonResponse({
        success: true,
        message: 'Zalo webhook event received successfully',
        event_name: payload.event_name || 'unknown'
      });
    }

    return createJsonResponse({ success: false, message: 'Dữ liệu App request không hợp lệ (Thiếu zaloId, rowName hoặc event_name).' });

  } catch (error) {
    return createJsonResponse({ success: false, message: error.message || String(error) });
  }
}

/**
 * 5. HÀM NGHIỆP VỤ: GẠCH NỢ TỰ ĐỘNG TỪ SEPAY WEBHOOK
 * Xử lý LockService, regex trích xuất ID/Ngày/Row, gạch nợ Cột F (thành TRUE) và đồng bộ ListStudents
 */
function doPostPay(payload) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000); // Khóa tránh xung đột ghi dữ liệu song song

    // Hỗ trợ nếu payload được truyền trực tiếp object hoặc chứa postData.contents
    if (payload && payload.postData && payload.postData.contents) {
      try {
        payload = JSON.parse(payload.postData.contents);
      } catch (err) {}
    }

    if (!payload || typeof payload !== 'object') {
      return createJsonResponse({ success: false, message: "Payload rỗng hoặc không hợp lệ" });
    }

    if (payload.transferType && payload.transferType !== "in") {
      return createJsonResponse({ success: true, message: "Ignored transferType out" });
    }

    var content = String(payload.content || "").toUpperCase();

    // Đọc cả cụm thanh toán để không lấy nhầm ngày từ mã giao dịch ngân hàng.
    // Hỗ trợ 24102026, 24-10-2026, 24/10/2026 và hậu tố như R3.CT.
    var match = content.match(/DH\s*([0-9]{15,20})\s+(\d{2})([-\/]?)(\d{2})\3(\d{4})\s+R(\d+)(?!\d)/i);

    if (!match) {
      return createJsonResponse({
        success: false,
        message: 'Không đọc được cụm DH<ZaloID> <ngày> R<dòng>; chưa gạch nợ.'
      });
    }

    var extractedUserId = match[1];
    var day = Number(match[2]);
    var month = Number(match[4]);
    var year = Number(match[5]);
    var paymentDate = new Date(year, month - 1, day);
    if (paymentDate.getFullYear() !== year ||
        paymentDate.getMonth() !== month - 1 ||
        paymentDate.getDate() !== day) {
      return createJsonResponse({ success: false, message: 'Ngày trong nội dung CK không hợp lệ; chưa gạch nợ.' });
    }

    var extractedDate = match[2] + '-' + match[4] + '-' + match[5];
    var targetRow = Number(match[6]);

    // Chỉ ghi đúng tab trong nội dung CK, không chuyển sang tab mới nhất.
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var targetSheet = ss.getSheetByName(extractedDate);

    if (!targetSheet) {
      return createJsonResponse({ success: false, message: 'Không tìm thấy tab ' + extractedDate + '; chưa gạch nợ.' });
    }

    // Kiểm tra dòng targetRow
    var displayRecords = targetSheet.getDataRange().getDisplayValues();
    if (targetRow < 2 || targetRow > displayRecords.length) {
      return createJsonResponse({ success: false, message: 'Dòng ' + targetRow + ' nằm ngoài phạm vi của Sheet' });
    }

    var studentName = String(displayRecords[targetRow - 1][1] || '').trim(); // Cột B (Tên)
    if (!studentName || studentName.toLowerCase().indexOf('tổng') !== -1) {
      return createJsonResponse({ success: false, message: 'Dòng ' + targetRow + ' không chứa tên thành viên hợp lệ' });
    }

    // Gạch nợ tại dòng targetRow
    var currentZaloInSheet = String(displayRecords[targetRow - 1][0] || '').trim();
    if (!currentZaloInSheet) {
      targetSheet.getRange(targetRow, 1).setValue(extractedUserId);
    }

    // Gạch nợ: Tích TRUE vào Cột F (Cột 6)
    targetSheet.getRange(targetRow, 6).setValue(true);

    // Đồng bộ sang tab ListStudents
    var listSheet = ss.getSheetByName(LIST_STUDENTS_TAB);
    if (listSheet) {
      updateOrInsertListSheet_(listSheet, ss, studentName, extractedUserId);
    }

    return createJsonResponse({
      success: true,
      message: 'Gạch nợ thành công cho ' + studentName + ' (' + extractedUserId + ') tại dòng ' + targetRow,
      sheetName: targetSheet.getName(),
      row: targetRow
    });

  } catch (error) {
    return createJsonResponse({ success: false, message: error.message || String(error) });
  } finally {
    lock.releaseLock();
  }
}

/**
 * 6. HÀM PHỤ TRỢ: TÌM TÊN HỌC VIÊN THEO ZALO ID TRONG LISTSTUDENTS
 */
function findNameByZaloId_(listSheet, targetZaloId) {
  if (!listSheet || !targetZaloId) return null;
  var values = listSheet.getDataRange().getDisplayValues();

  for (var i = 1; i < values.length; i++) {
    var name = String(values[i][0] || '').trim();
    var zaloId = String(values[i][2] || '').trim();

    if (zaloId && zaloId === targetZaloId) {
      return name;
    }
  }
  return null;
}

/**
 * 7. HÀM PHỤ TRỢ: CẬP NHẬT HOẶC THÊM HỌC VIÊN VÀO TAB LISTSTUDENTS
 */
function updateOrInsertListSheet_(listSheet, spreadsheet, targetName, zaloId) {
  if (!listSheet) {
    listSheet = spreadsheet.insertSheet(LIST_STUDENTS_TAB);
    listSheet.appendRow(['name', 'studentId', 'zaloId']);
  }

  var values = listSheet.getDataRange().getDisplayValues();
  var normalizedTargetName = String(targetName || '').trim().toLowerCase();

  if (!normalizedTargetName) return;

  for (var i = 1; i < values.length; i++) {
    var name = String(values[i][0] || '').trim().toLowerCase();

    if (name === normalizedTargetName) {
      listSheet.getRange(i + 1, 3).setValue(zaloId);
      return;
    }
  }

  listSheet.appendRow([targetName.trim(), '', zaloId]);
}

/**
 * 8. HÀM PHỤ TRỢ: PARSE MỘT HÀNG THÀNH OBJECT HỌC VIÊN
 */
function parseMemberRow_(rowValues, zaloId) {
  return {
    userId: zaloId,
    name: String(rowValues[1] || '').trim(),
    hours: toNumber_(rowValues[2]),
    amount: toNumber_(rowValues[3]),
    attendance: toBoolean_(rowValues[4]),
    isPaid: toBoolean_(rowValues[5]),
    note: String(rowValues[6] || '').trim()
  };
}

/**
 * 9. HÀM PHỤ TRỢ: ÉP KIỂU SỐ
 */
function toNumber_(value) {
  if (value === null || value === undefined || value === '') return 0;

  var str = String(value).trim();
  var cleaned = str.replace(/[^\d,.-]/g, '');

  if (cleaned.indexOf(',') !== -1 && cleaned.indexOf('.') !== -1) {
    if (cleaned.lastIndexOf('.') > cleaned.lastIndexOf(',')) {
      cleaned = cleaned.replace(/,/g, '');
    } else {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    }
  } else if (cleaned.indexOf(',') !== -1 || cleaned.indexOf('.') !== -1) {
    cleaned = cleaned.replace(/[,.]/g, '');
  }

  var number = Number(cleaned);
  return isNaN(number) ? 0 : number;
}

/**
 * 10. HÀM PHỤ TRỢ: ÉP KIỂU BOOLEAN
 */
function toBoolean_(value) {
  var normalized = String(value).trim().toLowerCase();
  return (
    value === true ||
    normalized === 'true' ||
    normalized === '1' ||
    normalized === 'yes' ||
    normalized === 'có' ||
    normalized === 'co'
  );
}

