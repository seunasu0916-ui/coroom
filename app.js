// corm — 회의실 예약 시스템 (순수 HTML/CSS/JS + Supabase)
(function () {
  'use strict';

  // ---------- Supabase client ----------
  const { createClient } = window.supabase;
  const supabaseClient = createClient(
    window.SUPABASE_CONFIG.url,
    window.SUPABASE_CONFIG.publishableKey
  );

  // ---------- Constants ----------
  const GRID_START_HOUR = 9; // 09:00
  const GRID_END_HOUR = 19; // 19:00 (exclusive end of last slot)
  const SLOT_HOURS = [];
  for (let h = GRID_START_HOUR; h < GRID_END_HOUR; h++) SLOT_HOURS.push(h);

  const TIME_OPTIONS = []; // "09:00" ... "19:00"
  for (let h = GRID_START_HOUR; h <= GRID_END_HOUR; h++) {
    TIME_OPTIONS.push(pad2(h) + ':00');
  }

  // ---------- State ----------
  const state = {
    currentDate: toDateStr(new Date('2026-07-14T00:00:00')), // 오늘 날짜 (DB 샘플 기준)
    rooms: [],
    reservations: [], // confirmed only, for currentDate
    pendingSlot: null, // { roomId, startTime }
    selectedReservation: null,
  };

  // Use actual today's date if reasonable; PRD sample data is anchored at 2026-07-14.
  // We still allow navigating freely.
  const today = new Date();
  const todayStr = toDateStr(today);
  state.currentDate = todayStr;

  // ---------- DOM refs ----------
  const el = {
    datePicker: document.getElementById('datePicker'),
    prevDayBtn: document.getElementById('prevDayBtn'),
    nextDayBtn: document.getElementById('nextDayBtn'),
    todayBtn: document.getElementById('todayBtn'),
    gridHeadRow: document.getElementById('gridHeadRow'),
    gridBody: document.getElementById('gridBody'),
    scheduleGrid: document.getElementById('scheduleGrid'),
    loadingIndicator: document.getElementById('loadingIndicator'),
    realtimeDot: document.getElementById('realtimeDot'),
    realtimeText: document.getElementById('realtimeText'),
    roomInfoPopover: document.getElementById('roomInfoPopover'),

    createModal: document.getElementById('createModal'),
    createForm: document.getElementById('createForm'),
    createRoomName: document.getElementById('createRoomName'),
    createDateText: document.getElementById('createDateText'),
    startTimeInput: document.getElementById('startTimeInput'),
    endTimeInput: document.getElementById('endTimeInput'),
    reserverNameInput: document.getElementById('reserverNameInput'),
    departmentInput: document.getElementById('departmentInput'),
    titleInput: document.getElementById('titleInput'),
    createErrorMsg: document.getElementById('createErrorMsg'),
    createSubmitBtn: document.getElementById('createSubmitBtn'),

    detailModal: document.getElementById('detailModal'),
    detailCode: document.getElementById('detailCode'),
    detailRoom: document.getElementById('detailRoom'),
    detailDate: document.getElementById('detailDate'),
    detailTime: document.getElementById('detailTime'),
    detailReserver: document.getElementById('detailReserver'),
    detailDepartment: document.getElementById('detailDepartment'),
    detailTitle: document.getElementById('detailTitle'),
    detailStatus: document.getElementById('detailStatus'),
    detailErrorMsg: document.getElementById('detailErrorMsg'),
    cancelReservationBtn: document.getElementById('cancelReservationBtn'),

    toast: document.getElementById('toast'),
  };

  // ---------- Helpers ----------
  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toDateStr(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function addDays(dateStr, delta) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + delta);
    return toDateStr(dt);
  }

  function formatDateHuman(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const weekday = ['일', '월', '화', '수', '목', '금', '토'][dt.getDay()];
    return `${y}년 ${m}월 ${d}일 (${weekday})`;
  }

  // time strings like "09:00:00" or "09:00" -> minutes since midnight
  function timeToMinutes(t) {
    const parts = t.split(':');
    return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
  }

  function minutesToHHMM(mins) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${pad2(h)}:${pad2(m)}`;
  }

  function showToast(message, type) {
    el.toast.textContent = message;
    el.toast.className = 'toast' + (type ? ' ' + type : '');
    el.toast.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      el.toast.hidden = true;
    }, 3200);
  }

  function openModal(modalEl) {
    modalEl.hidden = false;
  }

  function closeModal(modalEl) {
    modalEl.hidden = true;
  }

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeModal(document.getElementById(btn.dataset.close));
    });
  });

  [el.createModal, el.detailModal].forEach((overlay) => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal(overlay);
    });
  });

  // ---------- Data loading ----------
  async function loadRooms() {
    const { data, error } = await supabaseClient
      .from('rooms')
      .select('*')
      .order('id', { ascending: true });
    if (error) {
      console.error(error);
      showToast('회의실 정보를 불러오지 못했습니다: ' + error.message, 'error');
      return;
    }
    state.rooms = data || [];
  }

  async function loadReservationsForDate(dateStr) {
    const { data, error } = await supabaseClient
      .from('reservations')
      .select('*')
      .eq('reservation_date', dateStr)
      .order('start_time', { ascending: true });
    if (error) {
      console.error(error);
      showToast('예약 정보를 불러오지 못했습니다: ' + error.message, 'error');
      return;
    }
    state.reservations = data || [];
  }

  async function refreshAll() {
    el.loadingIndicator.hidden = false;
    el.scheduleGrid.hidden = true;
    await loadReservationsForDate(state.currentDate);
    renderGrid();
    el.loadingIndicator.hidden = true;
    el.scheduleGrid.hidden = false;
  }

  // ---------- Rendering ----------
  function renderHeader() {
    el.datePicker.value = state.currentDate;

    // clear existing room headers (keep time-col-head as first th)
    while (el.gridHeadRow.children.length > 1) {
      el.gridHeadRow.removeChild(el.gridHeadRow.lastChild);
    }

    state.rooms.forEach((room) => {
      const th = document.createElement('th');
      th.className = 'room-head';

      const nameSpan = document.createElement('div');
      nameSpan.className = 'room-head-name';
      nameSpan.textContent = room.name;
      nameSpan.tabIndex = 0;

      nameSpan.addEventListener('mouseenter', (e) => showRoomPopover(room, e));
      nameSpan.addEventListener('mousemove', (e) => positionPopover(e));
      nameSpan.addEventListener('mouseleave', hideRoomPopover);
      nameSpan.addEventListener('focus', (e) => showRoomPopover(room, e));
      nameSpan.addEventListener('blur', hideRoomPopover);

      const meta = document.createElement('div');
      meta.className = 'room-head-meta';
      meta.textContent = `정원 ${room.capacity}명 · ${room.floor} · ${room.equipment}`;

      th.appendChild(nameSpan);
      th.appendChild(meta);

      if (room.note) {
        const note = document.createElement('div');
        note.className = 'room-head-note';
        note.textContent = room.note;
        th.appendChild(note);
      }

      el.gridHeadRow.appendChild(th);
    });
  }

  function showRoomPopover(room, evt) {
    el.roomInfoPopover.innerHTML =
      `<strong>${escapeHtml(room.name)}</strong>` +
      `수용인원: ${room.capacity}명<br/>` +
      `층: ${escapeHtml(room.floor)}<br/>` +
      `장비: ${escapeHtml(room.equipment)}` +
      (room.note ? `<br/>비고: ${escapeHtml(room.note)}` : '');
    el.roomInfoPopover.hidden = false;
    positionPopover(evt);
  }

  function positionPopover(evt) {
    if (el.roomInfoPopover.hidden) return;
    const x = evt.clientX !== undefined ? evt.clientX : 0;
    const y = evt.clientY !== undefined ? evt.clientY : 0;
    const offset = 16;
    let left = x + offset;
    let top = y + offset;
    const rect = el.roomInfoPopover.getBoundingClientRect();
    if (left + 260 > window.innerWidth) left = x - 260 - offset;
    if (top + rect.height > window.innerHeight) top = y - rect.height - offset;
    el.roomInfoPopover.style.left = left + 'px';
    el.roomInfoPopover.style.top = top + 'px';
  }

  function hideRoomPopover() {
    el.roomInfoPopover.hidden = true;
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  // Build a per-room map of confirmed reservations sorted by start time
  function getConfirmedReservationsByRoom() {
    const map = new Map();
    state.rooms.forEach((r) => map.set(r.id, []));
    state.reservations
      .filter((r) => r.status === 'confirmed')
      .forEach((r) => {
        if (!map.has(r.room_id)) map.set(r.room_id, []);
        map.get(r.room_id).push(r);
      });
    map.forEach((list) => list.sort((a, b) => timeToMinutes(a.start_time) - timeToMinutes(b.start_time)));
    return map;
  }

  function renderGrid() {
    renderHeader();
    el.gridBody.innerHTML = '';

    const byRoom = getConfirmedReservationsByRoom();

    // Track, for each room, which slot-hour indices are already covered by a rendered rowspan cell
    const coveredUntil = new Map(); // roomId -> minutes until which covered
    state.rooms.forEach((r) => coveredUntil.set(r.id, -1));

    SLOT_HOURS.forEach((hour) => {
      const slotStartMin = hour * 60;
      const slotEndMin = slotStartMin + 60;
      const tr = document.createElement('tr');

      const timeTd = document.createElement('td');
      timeTd.className = 'time-cell';
      timeTd.textContent = `${pad2(hour)}:00`;
      tr.appendChild(timeTd);

      state.rooms.forEach((room) => {
        const covered = coveredUntil.get(room.id);
        if (covered >= slotEndMin) {
          // this slot is part of a previous rowspan cell; skip creating td
          return;
        }

        // find a reservation starting at or before this slot that overlaps it
        const reservations = byRoom.get(room.id) || [];
        const match = reservations.find((r) => {
          const s = timeToMinutes(r.start_time);
          const e = timeToMinutes(r.end_time);
          return s <= slotStartMin && e > slotStartMin;
        });

        if (match) {
          const s = timeToMinutes(match.start_time);
          const e = timeToMinutes(match.end_time);
          const span = Math.max(1, Math.ceil((e - s) / 60));
          // adjust span so it doesn't exceed grid end
          const maxSpanFromHere = SLOT_HOURS.length - SLOT_HOURS.indexOf(hour);
          const rowSpan = Math.min(span, maxSpanFromHere);

          const td = document.createElement('td');
          td.rowSpan = rowSpan;

          const block = document.createElement('div');
          block.className = 'reservation-block';
          block.innerHTML =
            `<div class="reservation-title">${escapeHtml(match.title)}</div>` +
            `<div class="reservation-meta">${escapeHtml(match.reserver_name)} · ${escapeHtml(match.department)}</div>` +
            `<div class="reservation-meta">${match.start_time.slice(0, 5)}–${match.end_time.slice(0, 5)}</div>` +
            `<div class="reservation-status-tag">● 확정</div>`;
          block.addEventListener('click', () => openDetailModal(match, room));

          td.appendChild(block);
          tr.appendChild(td);

          coveredUntil.set(room.id, s + rowSpan * 60);
        } else {
          const td = document.createElement('td');
          td.className = 'slot-cell empty';
          td.title = '클릭하여 예약';
          td.addEventListener('click', () => openCreateModal(room, hour));
          tr.appendChild(td);
        }
      });

      el.gridBody.appendChild(tr);
    });
  }

  // ---------- Create reservation modal ----------
  function populateTimeSelect(selectEl, disabledBefore) {
    selectEl.innerHTML = '';
    TIME_OPTIONS.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t;
      opt.textContent = t;
      selectEl.appendChild(opt);
    });
  }

  function openCreateModal(room, startHour) {
    state.pendingSlot = { roomId: room.id, room };
    el.createErrorMsg.hidden = true;
    el.createErrorMsg.textContent = '';
    el.createRoomName.textContent = room.name;
    el.createDateText.textContent = formatDateHuman(state.currentDate);

    populateTimeSelect(el.startTimeInput);
    populateTimeSelect(el.endTimeInput);

    const startVal = `${pad2(startHour)}:00`;
    el.startTimeInput.value = startVal;
    const endHour = Math.min(startHour + 1, GRID_END_HOUR);
    el.endTimeInput.value = `${pad2(endHour)}:00`;

    el.reserverNameInput.value = '';
    el.departmentInput.value = '';
    el.titleInput.value = '';

    openModal(el.createModal);
    setTimeout(() => el.reserverNameInput.focus(), 50);
  }

  function reservationsOverlap(aStart, aEnd, bStart, bEnd) {
    return aStart < bEnd && bStart < aEnd;
  }

  async function generateReservationCode() {
    const year = state.currentDate.slice(0, 4);
    // count existing reservations this year to build a sequence number (best-effort, not strictly atomic)
    const { count, error } = await supabaseClient
      .from('reservations')
      .select('id', { count: 'exact', head: true })
      .like('reservation_code', `B${year}%`);
    let seq = 1;
    if (!error && typeof count === 'number') {
      seq = count + 1;
    } else {
      seq = Math.floor(Math.random() * 900) + 100;
    }
    return `B${year}${String(seq).padStart(3, '0')}`;
  }

  el.createForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    el.createErrorMsg.hidden = true;

    const room = state.pendingSlot.room;
    const startTime = el.startTimeInput.value;
    const endTime = el.endTimeInput.value;
    const reserverName = el.reserverNameInput.value.trim();
    const department = el.departmentInput.value.trim();
    const title = el.titleInput.value.trim();

    if (!reserverName || !department || !title) {
      showCreateError('모든 항목을 입력해주세요.');
      return;
    }

    const startMin = timeToMinutes(startTime);
    const endMin = timeToMinutes(endTime);
    if (endMin <= startMin) {
      showCreateError('종료 시간은 시작 시간보다 이후여야 합니다.');
      return;
    }

    // client-side overlap check against currently loaded confirmed reservations
    const roomReservations = state.reservations.filter(
      (r) => r.room_id === room.id && r.status === 'confirmed'
    );
    const conflict = roomReservations.find((r) =>
      reservationsOverlap(startMin, endMin, timeToMinutes(r.start_time), timeToMinutes(r.end_time))
    );
    if (conflict) {
      showCreateError(
        `해당 시간대는 이미 예약되어 있습니다 (${conflict.start_time.slice(0, 5)}–${conflict.end_time.slice(0, 5)}, ${conflict.title}).`
      );
      return;
    }

    el.createSubmitBtn.disabled = true;
    el.createSubmitBtn.textContent = '저장 중...';

    try {
      // re-check against DB right before insert to reduce race window
      const { data: freshData, error: freshErr } = await supabaseClient
        .from('reservations')
        .select('*')
        .eq('room_id', room.id)
        .eq('reservation_date', state.currentDate)
        .eq('status', 'confirmed');

      if (freshErr) throw freshErr;

      const freshConflict = (freshData || []).find((r) =>
        reservationsOverlap(startMin, endMin, timeToMinutes(r.start_time), timeToMinutes(r.end_time))
      );
      if (freshConflict) {
        showCreateError(
          `방금 다른 사용자가 같은 시간대를 예약했습니다 (${freshConflict.start_time.slice(0, 5)}–${freshConflict.end_time.slice(0, 5)}). 다른 시간을 선택해주세요.`
        );
        await refreshAll();
        return;
      }

      const code = await generateReservationCode();

      const { error: insertErr } = await supabaseClient.from('reservations').insert({
        reservation_code: code,
        room_id: room.id,
        reserver_name: reserverName,
        department: department,
        title: title,
        reservation_date: state.currentDate,
        start_time: startTime,
        end_time: endTime,
        status: 'confirmed',
      });

      if (insertErr) {
        // unique_violation or exclusion constraint -> treat as conflict
        if (insertErr.code === '23505' || insertErr.code === '23P01') {
          showCreateError('해당 시간대는 이미 예약되어 충돌이 발생했습니다. 다른 시간을 선택해주세요.');
          await refreshAll();
          return;
        }
        throw insertErr;
      }

      closeModal(el.createModal);
      showToast('예약이 완료되었습니다.', 'success');
      await refreshAll();
    } catch (err) {
      console.error(err);
      showCreateError('예약 저장 중 오류가 발생했습니다: ' + (err.message || err));
    } finally {
      el.createSubmitBtn.disabled = false;
      el.createSubmitBtn.textContent = '예약하기';
    }
  });

  function showCreateError(msg) {
    el.createErrorMsg.textContent = msg;
    el.createErrorMsg.hidden = false;
  }

  // ---------- Detail / cancel modal ----------
  function openDetailModal(reservation, room) {
    state.selectedReservation = reservation;
    el.detailErrorMsg.hidden = true;

    el.detailCode.textContent = reservation.reservation_code;
    el.detailRoom.textContent = room ? room.name : reservation.room_id;
    el.detailDate.textContent = formatDateHuman(reservation.reservation_date);
    el.detailTime.textContent = `${reservation.start_time.slice(0, 5)} – ${reservation.end_time.slice(0, 5)}`;
    el.detailReserver.textContent = reservation.reserver_name;
    el.detailDepartment.textContent = reservation.department;
    el.detailTitle.textContent = reservation.title;

    if (reservation.status === 'confirmed') {
      el.detailStatus.innerHTML = '<span class="status-confirmed">● 확정</span>';
      el.cancelReservationBtn.hidden = false;
    } else {
      el.detailStatus.innerHTML = '<span class="status-cancelled">● 취소됨</span>';
      el.cancelReservationBtn.hidden = true;
    }

    openModal(el.detailModal);
  }

  el.cancelReservationBtn.addEventListener('click', async () => {
    const reservation = state.selectedReservation;
    if (!reservation) return;

    el.cancelReservationBtn.disabled = true;
    el.cancelReservationBtn.textContent = '취소 중...';
    el.detailErrorMsg.hidden = true;

    try {
      const { error } = await supabaseClient
        .from('reservations')
        .update({ status: 'cancelled' })
        .eq('id', reservation.id)
        .eq('status', 'confirmed'); // only cancel if still confirmed

      if (error) throw error;

      closeModal(el.detailModal);
      showToast('예약이 취소되었습니다.', 'success');
      await refreshAll();
    } catch (err) {
      console.error(err);
      el.detailErrorMsg.textContent = '취소 처리 중 오류가 발생했습니다: ' + (err.message || err);
      el.detailErrorMsg.hidden = false;
    } finally {
      el.cancelReservationBtn.disabled = false;
      el.cancelReservationBtn.textContent = '예약 취소';
    }
  });

  // ---------- Date navigation ----------
  el.prevDayBtn.addEventListener('click', () => {
    state.currentDate = addDays(state.currentDate, -1);
    refreshAll();
  });

  el.nextDayBtn.addEventListener('click', () => {
    state.currentDate = addDays(state.currentDate, 1);
    refreshAll();
  });

  el.todayBtn.addEventListener('click', () => {
    state.currentDate = todayStr;
    refreshAll();
  });

  el.datePicker.addEventListener('change', () => {
    if (el.datePicker.value) {
      state.currentDate = el.datePicker.value;
      refreshAll();
    }
  });

  // ---------- Realtime subscription ----------
  function setupRealtime() {
    const channel = supabaseClient
      .channel('reservations-changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'reservations' },
        (payload) => {
          const row = payload.new && Object.keys(payload.new).length ? payload.new : payload.old;
          if (row && row.reservation_date === state.currentDate) {
            refreshAll();
          }
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          el.realtimeDot.className = 'rt-dot connected';
          el.realtimeText.textContent = '실시간 연결됨';
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          el.realtimeDot.className = 'rt-dot error';
          el.realtimeText.textContent = '실시간 연결 오류';
        } else if (status === 'CLOSED') {
          el.realtimeDot.className = 'rt-dot';
          el.realtimeText.textContent = '연결 종료됨';
        }
      });
    return channel;
  }

  // ---------- Init ----------
  async function init() {
    el.datePicker.value = state.currentDate;
    await loadRooms();
    await refreshAll();
    setupRealtime();
  }

  init();
})();
