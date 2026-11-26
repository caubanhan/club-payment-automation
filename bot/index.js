import "dotenv/config";
import { ThreadType, Zalo } from "zca-js";
import { exec, spawn } from "node:child_process";
import { chmod, readFile, unlink, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { syncVotersToSheet } from "./google-sheet.js";

const zalo = new Zalo();
const groupId = process.env.ZALO_GROUP_ID;
const sessionFile = ".zalo-session.json";
const jobStateFile = "job-state.json";
const qrPath = fileURLToPath(new URL("./qr.png", import.meta.url));
const qrViewerPidFile = fileURLToPath(new URL("./qr-viewer.pid", import.meta.url));

const printHelp = () => {
  console.log(`Sử dụng: node index.js [lệnh]

Các lệnh:
  --help, -h        Hiển thị nội dung trợ giúp này
  --groups          Liệt kê các nhóm Zalo và group ID
  --now             Tạo poll ngay lập tức
  --latest-voters   Lấy danh sách người chọn phương án có nhiều vote nhất
  --sync-sheet      Lấy người vote và đồng bộ sang Google Sheet
  --scheduled       Chạy tác vụ theo ngày hiện tại (dùng cho cron/service)

Không truyền lệnh:
  Chạy bot tự động và kiểm tra các tác vụ theo lịch mỗi phút.`);
};

function openQrOnDesktop() {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    return;
  }

  const pythonScript = `
import os, sys, tkinter as tk
root = tk.Tk()
root.title('Zalo QR')
root.geometry('420x420')
img = tk.PhotoImage(file=sys.argv[1])
label = tk.Label(root, image=img)
label.pack(expand=True, fill='both', padx=16, pady=16)
root.protocol('WM_DELETE_WINDOW', lambda: (root.destroy(), os._exit(0)))
root.mainloop()
`;

  try {
    const child = spawn("python3", ["-c", pythonScript, qrPath], {
      detached: true,
      stdio: "ignore"
    });
    child.unref();
    writeFile(qrViewerPidFile, String(child.pid), "utf8").catch(() => {});
    console.log(`📱 QR đã mở trên desktop bằng trình xem riêng. PID=${child.pid}`);
  } catch (error) {
    const command = `xdg-open "${qrPath}"`;
    exec(command, (xdgError) => {
      if (xdgError) {
        console.warn("⚠️ Không mở được QR tự động trên màn hình desktop:", xdgError.message);
      }
    });
  }
}

async function closeQrOnDesktop() {
  try {
    const pid = Number((await readFile(qrViewerPidFile, "utf8")).trim());
    if (Number.isFinite(pid) && pid > 0) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // ignore if already closed
      }
    }
  } catch {
    // no pid file
  }

  try {
    await unlink(qrPath);
  } catch {
    // file không tồn tại, bỏ qua
  }

  try {
    await unlink(qrViewerPidFile);
  } catch {
    // file không tồn tại, bỏ qua
  }

  if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
    exec(`pkill -f "python3 -c .*Zalo QR"`, () => {});
  }
}

async function login() {
  try {
    const session = JSON.parse(await readFile(sessionFile, "utf8"));
    const api = await zalo.login(session);
    console.log("✅ Đã khôi phục phiên Zalo đã lưu!");
    return api;
  } catch (error) {
    console.log("ℹ️ Chưa có phiên hợp lệ, cần quét QR lần này.");
  }

  let sessionToSave;
  const api = await zalo.loginQR(
    { qrPath: "qr.png" },
    async (event) => {
      if (event.actions?.saveToFile) {
        await event.actions.saveToFile(qrPath);
        console.log(`📱 QR mới đã được lưu tại ${qrPath}. Hãy quét ngay.`);
        openQrOnDesktop();
      }
      if (event.data?.cookie) {
        sessionToSave = event.data;
      }
    }
  );

  if (sessionToSave) {
    await writeFile(sessionFile, JSON.stringify(sessionToSave, null, 2), "utf8");
    await chmod(sessionFile, 0o600);
    await closeQrOnDesktop();
    console.log(`💾 Đã lưu phiên đăng nhập vào ${sessionFile}`);
  }
  return api;
}

async function loadJobState() {
  try {
    return JSON.parse(await readFile(jobStateFile, "utf8"));
  } catch {
    return {};
  }
}

async function markJobCompleted(jobKey) {
  const state = await loadJobState();
  state[jobKey] = new Date().toISOString();
  await writeFile(jobStateFile, JSON.stringify(state, null, 2), "utf8");
  await chmod(jobStateFile, 0o600);
}

const getLocalDateKey = (date) => [
  date.getFullYear(),
  String(date.getMonth() + 1).padStart(2, "0"),
  String(date.getDate()).padStart(2, "0")
].join("-");

const getLatestSaturdayKey = (date) => {
  const saturday = new Date(date);
  saturday.setHours(0, 0, 0, 0);
  saturday.setDate(saturday.getDate() - ((saturday.getDay() + 1) % 7));
  return getLocalDateKey(saturday);
};

const getNextFridayAt21 = (date) => {
  const friday = new Date(date);
  friday.setHours(21, 0, 0, 0);
  friday.setDate(friday.getDate() + ((5 - friday.getDay() + 7) % 7));
  if (friday <= date) {
    friday.setDate(friday.getDate() + 7);
  }
  return friday;
};

async function run() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    printHelp();
    return;
  }

  // 1. Đăng nhập
  const api = await login();
  console.log("✅ Đã đăng nhập Zalo thành công!");

  if (process.argv.includes("--groups")) {
    const groups = await api.getAllGroups();
    const groupInfo = await api.getGroupInfo(Object.keys(groups.gridVerMap));

    for (const [id, group] of Object.entries(groupInfo.gridInfoMap)) {
      console.log(`${group.name} | ${id}`);
    }
    return;
  }

  // 2. Hàm tạo Poll
  const makePoll = async () => {
    try {
      const expiresAt = getNextFridayAt21(new Date());
      await api.createPoll({
        question: "🏸 Vote giờ cầu lông tuần mới:",
        options: [
          "Thứ 7 (11h - 13h)",
          "Thứ 7 (12h - 14h)",
          "Bận cày code / Vắng 😭"
        ],
        expiredTime: expiresAt.getTime() - Date.now(),
        allowMultiChoices: true
      }, groupId);
      await sendAnnouncement("@All vote sinh hoạt tuần mới cạ nhà ơi ~~");
      console.log("🚀 Đã bắn Poll và thông báo lên nhóm!");
      return true;
    } catch (err) {
      console.error("❌ Lỗi tạo poll:", err);
      return false;
    }
  };

  const getLatestPollVoters = async (syncToSheet = process.argv.includes("--sync-sheet")) => {
    try {
      const requestedPollDate = process.argv
        .find((argument) => argument.startsWith("--poll-date="))
        ?.slice("--poll-date=".length);
      const requestedPollOption = process.argv
        .find((argument) => argument.startsWith("--poll-option="))
        ?.slice("--poll-option=".length);
      const boardPages = [];
      const pageCount = requestedPollDate ? 5 : 1;
      for (let page = 1; page <= pageCount; page += 1) {
        const board = await api.getListBoard({ page, count: 20 }, groupId);
        boardPages.push(...(board.items ?? []));
      }
      const pollItems = boardPages
        .filter((item) => item.boardType === 3)
        .sort((first, second) => second.data.created_time - first.data.created_time);
      let latestPollItem = pollItems[0];

      if (requestedPollDate) {
        latestPollItem = undefined;
        for (const pollItem of pollItems) {
          const pollDetail = await api.getPollDetail(pollItem.data.poll_id);
          const createdDate = new Intl.DateTimeFormat("en-GB", {
            day: "2-digit",
            month: "2-digit"
          }).format(new Date(pollItem.data.created_time));
          if (pollDetail.question.includes(requestedPollDate) || createdDate === requestedPollDate) {
            latestPollItem = pollItem;
            break;
          }
        }
      }

      if (!latestPollItem) {
        if (requestedPollDate) {
          const recentQuestions = [];
          for (const pollItem of pollItems.slice(0, 10)) {
            const pollDetail = await api.getPollDetail(pollItem.data.poll_id);
            recentQuestions.push(pollDetail.question);
          }
          console.log("Các poll gần đây:", recentQuestions.join(" | "));
        }
        console.log(requestedPollDate
          ? `Không tìm thấy bình chọn ngày ${requestedPollDate} trong 20 poll gần nhất.`
          : "Không tìm thấy bình chọn nào trong nhóm.");
        return;
      }

      const poll = await api.getPollDetail(latestPollItem.data.poll_id);
      const selectedOptions = requestedPollOption
        ? poll.options.filter((option) => option.content.includes(requestedPollOption))
        : [];
      const highestVoteCount = Math.max(...poll.options.map((option) => option.votes));
      const topOptions = selectedOptions.length > 0
        ? selectedOptions
        : poll.options.filter((option) => option.votes === highestVoteCount);
      const voterIds = [...new Set(topOptions.flatMap((option) => option.voters))];
      const memberInfo = voterIds.length > 0
        ? await api.getGroupMembersInfo(voterIds)
        : { profiles: {} };

      const voters = voterIds.map((id) => {
        const normalizedId = id.replace(/_0$/, "");
        const profile = memberInfo.profiles[id] ?? memberInfo.profiles[normalizedId] ?? {};

        return {
          zalo_id: profile.id?.trim() ?? normalizedId,
          displayName: profile.displayName ?? id,
          attended: true
        };
      });

      const result = {
        question: poll.question,
        topOptions: topOptions.map((option) => ({
          option: option.content,
          votes: option.votes
        })),
        voters
      };
      console.log(JSON.stringify(result, null, 2));

      if (syncToSheet) {
        const synced = await syncVotersToSheet(voters);
        console.log(`✅ Đã nhân bản tab mẫu và ghi ${synced.total} người vào tab ${synced.targetSheetName}.`);
      }
      return true;
    } catch (err) {
      console.error("❌ Lỗi lấy danh sách người vote:", err);
      return false;
    }
  };

  const closeLatestPoll = async () => {
    try {
      const board = await api.getListBoard({ page: 1, count: 20 }, groupId);
      const latestPollItem = board.items
        .filter((item) => item.boardType === 3)
        .sort((first, second) => second.data.created_time - first.data.created_time)[0];

      if (!latestPollItem) {
        console.log("Không tìm thấy bình chọn nào để đóng.");
        return false;
      }

      await api.lockPoll(latestPollItem.data.poll_id);
      console.log(`🔒 Đã đóng poll ${latestPollItem.data.poll_id}.`);
      return true;
    } catch (err) {
      console.error("❌ Lỗi đóng poll:", err);
      return false;
    }
  };

  const sendAnnouncement = async (message) => {
    try {
      await api.sendMessage({
        msg: message,
        mentions: [{ pos: 0, uid: "-1", len: 4 }]
      }, groupId, ThreadType.Group);
      console.log(`📣 Đã gửi: ${message}`);
      return true;
    } catch (err) {
      console.error("❌ Lỗi gửi thông báo:", err);
      return false;
    }
  };

  if (process.argv.includes("--latest-voters") || process.argv.includes("--sync-sheet")) {
    await getLatestPollVoters();
    return;
  }

  if (process.argv.includes("--now")) {
    await makePoll();
    return;
  }

  if (process.argv.includes("--scheduled")) {
    const day = new Date().getDay();
    const hour = new Date().getHours();
    const scheduledMessages = {
      3: "@All Mọi người đâu rồi, cho em thấy cánh tay mọi người đi ~~",
      4: "@All Gia đình mình khỏe không, ai chưa thì hôm nay nhớ vote nhé ~~",
      5: hour >= 12
        ? "@All Em sắp đóng form rùi nhaa"
        : "@All Nay hạn chót rồi nè, nhanh tay chốt slot nha cạ nhà iu ~~"
    };

    if (day === 1) {
      await makePoll();
    } else if (scheduledMessages[day]) {
      await sendAnnouncement(scheduledMessages[day]);
    }
    return;
  }

  const now = new Date();
  const day = now.getDay();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const createJobs = (dateKey, saturdaySyncKey) => [
    {
      key: saturdaySyncKey,
      day: null,
      minutes: 9 * 60,
      run: () => getLatestPollVoters(true)
    },
    {
      key: `${dateKey}-monday-poll`,
      day: 1,
      minutes: 9 * 60,
      run: makePoll
    },
    {
      key: `${dateKey}-wednesday-reminder`,
      day: 3,
      minutes: 9 * 60,
      run: () => sendAnnouncement("@All Mọi người đâu rồi, cho em thấy cánh tay mọi người đi ~~")
    },
    {
      key: `${dateKey}-thursday-reminder`,
      day: 4,
      minutes: 9 * 60,
      run: () => sendAnnouncement("@All Gia đình mình khỏe không, ai chưa thì hôm nay nhớ vote nhé ~~")
    },
    {
      key: `${dateKey}-friday-morning-reminder`,
      day: 5,
      minutes: 9 * 60,
      run: () => sendAnnouncement("@All Nay hạn chót rồi nè, nhanh tay chốt slot nha cạ nhà iu ~~")
    },
    {
      key: `${dateKey}-friday-evening-reminder`,
      day: 5,
      minutes: 19 * 60,
      run: () => sendAnnouncement("@All Em sắp đóng form rùi nhaa")
    },
    {
      key: `${dateKey}-friday-close-poll`,
      day: 5,
      minutes: 21 * 60,
      run: closeLatestPoll
    },
  ];

  let isCheckingJobs = false;
  const checkScheduledJobs = async () => {
    if (isCheckingJobs) {
      return;
    }

    isCheckingJobs = true;
    try {
      const currentTime = new Date();
      const currentDay = currentTime.getDay();
      const currentTimeInMinutes = currentTime.getHours() * 60 + currentTime.getMinutes();
      const currentDateKey = getLocalDateKey(currentTime);
      const currentSaturdayKey = getLatestSaturdayKey(currentTime);
      const currentSaturdaySyncKey = `${currentSaturdayKey}-saturday-sync`;
      const currentState = await loadJobState();
      const jobs = createJobs(currentDateKey, currentSaturdaySyncKey);

      for (const job of jobs) {
        const isSaturdaySync = job.key === currentSaturdaySyncKey;
        const isMissedSaturdaySync = isSaturdaySync
          && (currentDay !== 6 || currentTimeInMinutes >= job.minutes);
        const isTodayJob = job.key.startsWith(currentDateKey) && job.day === currentDay
          && currentTimeInMinutes >= job.minutes;
        if ((!isMissedSaturdaySync && !isTodayJob) || currentState[job.key]) {
          continue;
        }

        console.log(`⏰ Đang chạy tác vụ đến hạn: ${job.key}`);
        if (await job.run()) {
          await markJobCompleted(job.key);
        }
      }
    } finally {
      isCheckingJobs = false;
    }
  };

  await checkScheduledJobs();
  setInterval(checkScheduledJobs, 60 * 1000);

  console.log("🤖 Bot đang chờ đến giờ để tạo Poll...");
}

run();  