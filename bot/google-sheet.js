import "dotenv/config";
import { google } from "googleapis";
import { readFile } from "node:fs/promises";

const credentialsFile = process.env.GOOGLE_CREDENTIALS_FILE ?? "credentials.json";
const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
const templateSheetId = process.env.GOOGLE_TEMPLATE_SHEET_ID
  ? Number(process.env.GOOGLE_TEMPLATE_SHEET_ID)
  : undefined;
const templateSheetName = process.env.GOOGLE_TEMPLATE_SHEET_NAME ?? "TEMPLATE";

const normalizeZaloId = (value) => String(value ?? "").trim().replace(/_0$/, "");
const splitTsvLine = (line) => line.split("\t").map((value) => value.trim());

async function loadMasterData() {
  const content = await readFile(process.env.MASTER_DATA_FILE ?? "master_data.csv", "utf8");
  const rows = content.split(/\r?\n/).filter(Boolean).map(splitTsvLine);
  const headers = rows.shift() ?? [];
  const idIndex = headers.indexOf("zalo_id");
  const nameIndex = headers.indexOf("realName") >= 0
    ? headers.indexOf("realName")
    : headers.indexOf("Ho_ten");

  if (idIndex < 0 || nameIndex < 0) {
    throw new Error("master_data.csv phải có cột zalo_id và realName");
  }

  return new Map(rows.map((row) => [normalizeZaloId(row[idIndex]), row[nameIndex]]));
}

async function getSheetsClient() {
  if (!spreadsheetId) {
    throw new Error("Thiếu biến môi trường GOOGLE_SPREADSHEET_ID");
  }
  const auth = new google.auth.GoogleAuth({
    keyFile: credentialsFile,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"]
  });
  return google.sheets({ version: "v4", auth });
}

async function findTotalRow(sheets, sheetName) {
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `'${sheetName}'!B:C`
  });
  const totalRowIndex = (response.data.values ?? []).findIndex((row) =>
    row.some((value) => /tổng/i.test(String(value)))
  );
  if (totalRowIndex < 0) {
    throw new Error(`Không tìm thấy ô chứa chữ Tổng ở cột B/C của tab ${sheetName}`);
  }
  return totalRowIndex + 1;
}

export async function syncVotersToSheet(voters) {
  const masterData = await loadMasterData();
  const data_ABC = voters.map((voter) => {
    const zaloId = normalizeZaloId(voter.zalo_id ?? voter.id);
    const realName = masterData.get(zaloId)?.trim();
    const displayName = (voter.displayName ?? voter.name)?.trim();

    return [zaloId, realName || displayName || zaloId, 2];
  });
  const data_EF = voters.map((voter) => [voter.attended ?? true, false]);
  const formatDate = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(new Date()).replaceAll("/", "-");
  const targetSheetName = process.env.GOOGLE_TARGET_SHEET_NAME
    ?? formatDate;
  const sheets = await getSheetsClient();
  const spreadsheet = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: "sheets.properties"
  });
  const sourceSheet = spreadsheet.data.sheets?.find((sheet) =>
    Number.isInteger(templateSheetId)
      ? sheet.properties?.sheetId === templateSheetId
      : sheet.properties?.title === templateSheetName
  );
  let sourceSheetId = templateSheetId;
  let sourceSheetName = templateSheetName;
  if (!Number.isInteger(sourceSheetId)) {
    sourceSheetId = sourceSheet?.properties?.sheetId;
  }
  if (sourceSheet?.properties?.title) {
    sourceSheetName = sourceSheet.properties.title;
  }
  if (!sourceSheet || !Number.isInteger(sourceSheetId)) {
    throw new Error(`Không tìm thấy tab mẫu: ${templateSheetName}`);
  }
  const totalRow = await findTotalRow(sheets, sourceSheetName);
  if (totalRow <= data_ABC.length + 1) {
    throw new Error(`Dòng Tổng (${totalRow}) không nằm sau ${data_ABC.length} dòng người`);
  }

  const duplicateResponse = await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{
        duplicateSheet: {
          sourceSheetId,
          newSheetName: targetSheetName
        }
      }]
    }
  });

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `'${targetSheetName}'!A2`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: data_ABC }
  });

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `'${targetSheetName}'!E2`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: data_EF }
  });

  const targetSheetId = duplicateResponse.data.replies?.[0]?.duplicateSheet?.properties?.sheetId;
  if (!Number.isInteger(targetSheetId)) {
    throw new Error("Google Sheets không trả về ID của tab mới");
  }

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{
        deleteDimension: {
          range: {
            sheetId: targetSheetId,
            dimension: "ROWS",
            startIndex: data_ABC.length + 1,
            endIndex: totalRow - 1
          }
        }
      }]
    }
  });

  return {
    targetSheetName,
    targetSheetId,
    total: voters.length
  };
}
