// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - STUDENT DIRECTORY (POSTGRESQL V2.0)
 * File: supabase/functions/api/modules/directory-student.ts
 */

import {
  getMyanmarDateString,
  normalizeFyClean,
  getFyShortCode,
  sanitizeFyidStr,
  autoDetectGender,
  generateUniqueId,
  generateFyNo
} from "../core/utils.ts";
import { verifyRecordMutationPolicy } from "../core/rbac.ts";

export async function getStudentData(db: any, body: any) {
  try {
    const activeFy = normalizeFyClean(body.fy);
    const classFilter = String(body.class || body.grade || "").trim();
    const statusFilter = String(body.status || "").trim().toLowerCase();
    const searchVal = String(body.searchVal || "").trim();
    const isExport = body.isExport === true || body.isExport === "true";
    const forDropdown = body.forDropdown === true || body.forDropdown === "true";

    const page = Math.max(1, parseInt(body.page || 1, 10) || 1);
    const maxLimit = isExport ? 5000 : (forDropdown ? 2000 : 200);
    const defaultLimit = isExport ? 5000 : (forDropdown ? 1000 : 20);
    const limit = Math.min(maxLimit, Math.max(1, parseInt(body.limit || defaultLimit, 10) || defaultLimit));
    const offset = (page - 1) * limit;

    const whereClauses: string[] = [];
    const params: any[] = [];

    if (body.fy && String(body.fy).trim().toLowerCase() !== "all") {
      whereClauses.push(`fy = ?`);
      params.push(activeFy);
    }

    if (classFilter && classFilter.toLowerCase() !== "all") {
      whereClauses.push(`class = ?`);
      params.push(classFilter);
    }

    if (statusFilter === "active") {
      whereClauses.push(`status = 'Active' AND COALESCE(transfer_date, '') = ''`);
    } else if (statusFilter === "inactive") {
      whereClauses.push(`(COALESCE(status, '') != 'Active' OR COALESCE(transfer_date, '') != '')`);
    }

    if (searchVal) {
      whereClauses.push(
        `(name ILIKE ? OR fyid ILIKE ? OR fyid_name ILIKE ? OR CAST(student_id AS TEXT) ILIKE ? OR class ILIKE ? OR category ILIKE ? OR phone_no ILIKE ? OR COALESCE(nfc_tag_id, '') ILIKE ?)`
      );
      const p = `%${searchVal}%`;
      params.push(p, p, p, p, p, p, p, p);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    const selectCols = `id, student_id, no, stu_status, date, fy, fyid, name, fyid_name, class, category, promo, status, transfer_date, gender, nfc_tag_id, parents_name, phone_no, address, uniqueid`;

    const dataQuery = `
      SELECT ${selectCols}
      FROM student
      ${whereSql}
      ORDER BY no DESC, id DESC
      LIMIT ? OFFSET ?
    `;

    let rawRows: any[] = [];
    let totalRows = 0;
    let totalActive = 0;
    let totalInactive = 0;

    if (isExport) {
      const expBatch = [db.prepare(dataQuery).bind(...params, limit, offset)];
      if (page === 1) {
        expBatch.push(db.prepare(`SELECT COUNT(id) as "totalCount" FROM student ${whereSql}`).bind(...params));
      }
      const expRes = await db.batch(expBatch);
      rawRows = expRes[0]?.results || [];
      totalRows = (page === 1) ? parseInt(expRes[1]?.results?.[0]?.totalCount || 0, 10) : 0;
    } else {
      const [statsRes, rowsRes] = await db.batch([
        db.prepare(`
          SELECT
            COUNT(id) as "totalCount",
            COALESCE(SUM(CASE WHEN status = 'Active' AND COALESCE(transfer_date, '') = '' THEN 1 ELSE 0 END), 0) as "activeCount",
            COALESCE(SUM(CASE WHEN COALESCE(status, '') != 'Active' OR COALESCE(transfer_date, '') != '' THEN 1 ELSE 0 END), 0) as "inactiveCount"
          FROM student
          ${whereSql}
        `).bind(...params),
        db.prepare(dataQuery).bind(...params, limit, offset)
      ]);

      const statsRow = statsRes?.results?.[0] || {};
      rawRows = rowsRes?.results || [];
      totalRows = parseInt(statsRow.totalCount || 0, 10);
      totalActive = parseInt(statsRow.activeCount || 0, 10);
      totalInactive = parseInt(statsRow.inactiveCount || 0, 10);
    }

    const formattedRows = rawRows.map((row: any) => {
      const transDateVal = row.transfer_date || "";
      const isTransferred = Boolean(transDateVal);
      const finalStatus = isTransferred ? "Inactive" : (row.status || "Active");
      const cleanId = parseInt(row.student_id || row.id, 10) || 1;
      const cleanFyid = sanitizeFyidStr(row.fyid || "");

      return {
        id: cleanId,
        no: parseInt(row.no, 10) || cleanId,
        stuStatus: row.stu_status || "New Student",
        date: row.date || "",
        fy: normalizeFyClean(row.fy || activeFy),
        studentId: cleanId,
        fyid: cleanFyid,
        name: row.name || "",
        fyidName: row.fyid_name || `[${cleanFyid}] ${row.name}`,
        class: row.class || "",
        category: row.category || "Boarder",
        promo: row.promo || "Original price",
        status: finalStatus,
        transferDate: transDateVal,
        gender: row.gender || autoDetectGender(row.name),
        nfcTagId: row.nfc_tag_id || "",
        parentsName: row.parents_name || "",
        phoneNo: row.phone_no || "",
        address: row.address || "",
        uniqueId: row.uniqueid || `STU_${row.id}`
      };
    });

    return {
      success: true,
      data: formattedRows,
      totalRows,
      page,
      limit,
      stats: {
        totalActive,
        totalInactive,
        total: totalRows
      }
    };
  } catch (err: any) {
    console.error("Error in getStudentData:", err);
    return { success: false, message: "ကျောင်းသားစာရင်း ရယူရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function lookupStudentById(db: any, body: any) {
  try {
    const rawLookup = String(body.studentId || body.id || body.nfcTagId || "").trim();
    const studentId = parseInt(rawLookup, 10);
    if ((!studentId || isNaN(studentId)) && !rawLookup) {
      return { success: false, message: "Student ID မမှန်ကန်ပါ။" };
    }

    const requestedFy = body.fy ? normalizeFyClean(body.fy) : "";
    let row: any = null;

    if (requestedFy && studentId > 0) {
      row = await db.prepare(`
        SELECT student_id, id, fy, name, class, category, promo, status, nfc_tag_id, parents_name, phone_no, address, fyid
        FROM student
        WHERE student_id = ? AND fy IN (?, ?)
        ORDER BY id DESC LIMIT 1
      `).bind(studentId, requestedFy, `FY ${requestedFy}`).first();
    }

    if (!row && studentId > 0) {
      row = await db.prepare(`
        SELECT student_id, id, fy, name, class, category, promo, status, nfc_tag_id, parents_name, phone_no, address, fyid
        FROM student
        WHERE student_id = ?
        ORDER BY id DESC LIMIT 1
      `).bind(studentId).first();
    }

    if (!row && rawLookup) {
      row = await db.prepare(`
        SELECT student_id, id, fy, name, class, category, promo, status, nfc_tag_id, parents_name, phone_no, address, fyid
        FROM student
        WHERE nfc_tag_id = ? OR fyid = ? OR CAST(id AS TEXT) = ?
        ORDER BY id DESC LIMIT 1
      `).bind(rawLookup, rawLookup, String(studentId || 0)).first();
    }

    if (!row) {
      return { success: false, message: "ကျောင်းသား ရှာမတွေ့ပါ။" };
    }

    const cleanId = row.student_id || row.id;
    const targetFy = requestedFy || normalizeFyClean(row.fy);
    const fyShort = getFyShortCode(targetFy);
    const paddedId = String(cleanId).padStart(4, "0");
    const resolvedFyid = (requestedFy && normalizeFyClean(row.fy) !== requestedFy)
      ? `${fyShort}-STU-${paddedId}`
      : sanitizeFyidStr(row.fyid || `${fyShort}-STU-${paddedId}`);

    return {
      success: true,
      data: {
        id: cleanId,
        studentId: cleanId,
        fy: targetFy,
        enrolledFy: normalizeFyClean(row.fy || targetFy),
        name: row.name || "",
        class: row.class || "",
        category: row.category || "Boarder",
        promo: row.promo || "Original price",
        status: row.status || "Active",
        nfcTagId: row.nfc_tag_id || "",
        parentsName: row.parents_name || "",
        phoneNo: row.phone_no || "",
        address: row.address || "",
        fyid: resolvedFyid
      }
    };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

export async function saveStudentEntry(db: any, userSession: any, body: any) {
  try {
    const entryDate = getMyanmarDateString(body.date);
    const cleanFy = normalizeFyClean(body.fy, entryDate);
    const fyShort = body.fyShort || getFyShortCode(cleanFy);

    const isPrivilegedAdmin = ["Owner", "Admin"].includes(userSession?.role || "");
    const isMigration = isPrivilegedAdmin && Boolean(body.isMigration || body.directImport);

    const uniqueid = (isMigration && body.uniqueId)
      ? String(body.uniqueId).trim()
      : generateUniqueId("STU");

    let studentId = parseInt(body.studentId || body.id, 10);
    if (!studentId || isNaN(studentId)) {
      const maxRow = await db.prepare("SELECT MAX(student_id) as max_id FROM student").first();
      const currentMax = maxRow && maxRow.max_id ? parseInt(maxRow.max_id, 10) : 0;
      studentId = currentMax + 1;
    }

    const paddedId = String(studentId).padStart(4, "0");
    const fyid = (body.fyid && String(body.fyid).trim())
      ? sanitizeFyidStr(body.fyid)
      : `${fyShort}-STU-${paddedId}`;

    const studentName = String(body.name || "").trim();
    const fyidName = body.fyidName || `[${fyid}] ${studentName}`;
    const detectedGender = body.gender || autoDetectGender(studentName);
    const nfcTagId = String(body.nfcTagId || body.nfc_tag_id || "").trim() || null;

    const transferDateVal = String(body.transferDate || body.transfer_date || "").trim();
    const finalStatus = transferDateVal ? "Inactive" : (body.status || "Active");

    if (!isMigration) {
      const existingSameFy = await db.prepare(
        `SELECT id, uniqueid FROM student WHERE fy IN (?, ?) AND student_id = ? LIMIT 1`
      ).bind(cleanFy, `FY ${cleanFy}`, studentId).first();

      if (existingSameFy) {
        await db.prepare(`
          UPDATE student SET
            stu_status = ?, date = ?, fy = ?, student_id = ?, fyid = ?, name = ?, fyid_name = ?,
            class = ?, category = ?, promo = ?, transfer_date = ?, status = ?, gender = ?,
            nfc_tag_id = ?, parents_name = ?, phone_no = ?, address = ?
          WHERE id = ?
        `).bind(
          body.stuStatus || body.stu_status || "Old Student", entryDate, cleanFy, studentId, fyid, studentName, fyidName,
          body.class || "KG Student", body.category || "Boarder", body.promo || "Original price",
          transferDateVal, finalStatus, detectedGender,
          nfcTagId, body.parentsName || "", body.phoneNo || "", body.address || "",
          existingSameFy.id
        ).run();

        return {
          success: true,
          message: `ကျောင်းသား (ID ${studentId}) ၏ ${cleanFy} စာရင်းအား အောင်မြင်စွာ ပြင်ဆင်သိမ်းဆည်းပြီးပါပြီ။`,
          studentId,
          fyid,
          uniqueId: existingSameFy.uniqueid
        };
      }
    }

    const assignedNo = (isMigration && body.no)
      ? parseInt(body.no, 10)
      : (parseInt(body.no, 10) || await generateFyNo(db, "student", cleanFy));

    const onConflictClause = isMigration
      ? `ON CONFLICT (uniqueid) DO UPDATE SET
          stu_status = EXCLUDED.stu_status, date = EXCLUDED.date, fy = EXCLUDED.fy,
          student_id = EXCLUDED.student_id, fyid = EXCLUDED.fyid, name = EXCLUDED.name,
          fyid_name = EXCLUDED.fyid_name, class = EXCLUDED.class, category = EXCLUDED.category,
          promo = EXCLUDED.promo, transfer_date = EXCLUDED.transfer_date, status = EXCLUDED.status,
          gender = EXCLUDED.gender, nfc_tag_id = EXCLUDED.nfc_tag_id, parents_name = EXCLUDED.parents_name,
          phone_no = EXCLUDED.phone_no, address = EXCLUDED.address`
      : "";

    await db.prepare(`
      INSERT INTO student (
        no, stu_status, date, fy, student_id, fyid, name, fyid_name,
        class, category, promo, transfer_date, status, gender,
        nfc_tag_id, parents_name, phone_no, address, created_by, created_at, uniqueid
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)
      ${onConflictClause}
    `).bind(
      assignedNo, body.stuStatus || body.stu_status || "New Student", entryDate,
      cleanFy, studentId, fyid, studentName, fyidName,
      body.class || "KG Student", body.category || "Boarder", body.promo || "Original price",
      transferDateVal, finalStatus, detectedGender,
      nfcTagId, body.parentsName || "", body.phoneNo || "", body.address || "",
      userSession?.name || "Admin", uniqueid
    ).run();

    return {
      success: true,
      message: "ကျောင်းသားသစ် မှတ်တမ်း အောင်မြင်စွာ သိမ်းဆည်းပြီးပါပြီ။",
      studentId,
      fyid,
      uniqueId: uniqueid
    };
  } catch (err: any) {
    console.error("Error in saveStudentEntry:", err);
    return { success: false, message: "ကျောင်းသား မှတ်တမ်း သိမ်းဆည်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function updateStudentEntry(db: any, userSession: any, body: any) {
  try {
    const uniqueid = body.uniqueId || body.uniqueid;
    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare(
      `SELECT id, no, stu_status, date, fy, student_id, fyid, name, class, category, promo, nfc_tag_id, created_at, uniqueid
       FROM student WHERE uniqueid = ?`
    ).bind(uniqueid).first();
    if (!existing) return { success: false, message: "ပြင်ဆင်မည့် ကျောင်းသားမှတ်တမ်း ရှာမတွေ့ပါ။" };

    const recordDate = existing.created_at ? String(existing.created_at).slice(0, 10) : existing.date;
    const policy = verifyRecordMutationPolicy(userSession, recordDate, true);
    if (!policy.allowed) return { success: false, message: policy.message };

    const entryDate = getMyanmarDateString(body.date || existing.date);
    const oldCleanFy = normalizeFyClean(existing.fy);
    const cleanFy = normalizeFyClean(body.fy || existing.fy, entryDate);

    const studentId = parseInt(body.studentId || body.id || existing.student_id || existing.id, 10);
    const paddedId = String(studentId).padStart(4, "0");
    const fyShort = body.fyShort || getFyShortCode(cleanFy);
    const fyid = `${fyShort}-STU-${paddedId}`;
    const studentName = String(body.name || existing.name || "").trim();
    const fyidName = `[${fyid}] ${studentName}`;
    const detectedGender = body.gender || autoDetectGender(studentName);
    const nfcTagId = body.nfcTagId !== undefined
      ? (String(body.nfcTagId || "").trim() || null)
      : (existing.nfc_tag_id || null);

    const transferDateVal = String(body.transferDate || body.transfer_date || "").trim();
    const finalStatus = transferDateVal ? "Inactive" : (body.status || "Active");

    if (oldCleanFy && cleanFy && oldCleanFy !== cleanFy) {
      const existingTargetFyRow = await db.prepare(
        `SELECT id, uniqueid FROM student WHERE fy IN (?, ?) AND student_id = ? LIMIT 1`
      ).bind(cleanFy, `FY ${cleanFy}`, studentId).first();

      const enrollStatus = (cleanFy > oldCleanFy) ? "Old Student" : (body.stuStatus || "Old Student");

      if (existingTargetFyRow) {
        await db.prepare(`
          UPDATE student SET
            stu_status = ?, date = ?, fy = ?, student_id = ?, fyid = ?, name = ?, fyid_name = ?,
            class = ?, category = ?, promo = ?, transfer_date = ?, status = ?, gender = ?,
            nfc_tag_id = ?, parents_name = ?, phone_no = ?, address = ?
          WHERE id = ?
        `).bind(
          enrollStatus, entryDate, cleanFy, studentId, fyid, studentName, fyidName,
          body.class || existing.class || "", body.category || existing.category || "Boarder",
          body.promo || existing.promo || "Original price", transferDateVal,
          finalStatus, detectedGender, nfcTagId, body.parentsName || "", body.phoneNo || "",
          body.address || "", existingTargetFyRow.id
        ).run();

        return {
          success: true,
          cloned: true,
          studentId,
          fyid,
          uniqueId: existingTargetFyRow.uniqueid,
          message: `မူလ (${oldCleanFy}) စာရင်းကို မပျက်စီးစေဘဲ (${cleanFy}) ပညာသင်နှစ်စာရင်း (${fyid}) အား အောင်မြင်စွာ ပြင်ဆင်သိမ်းဆည်းပြီးပါပြီ။`
        };
      }

      const newNo = await generateFyNo(db, "student", cleanFy);
      const newUniqueId = generateUniqueId("STU");

      await db.prepare(`
        INSERT INTO student (
          no, stu_status, date, fy, student_id, fyid, name, fyid_name,
          class, category, promo, transfer_date, status, gender,
          nfc_tag_id, parents_name, phone_no, address, created_by, created_at, uniqueid
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)
      `).bind(
        newNo, enrollStatus, entryDate, cleanFy, studentId, fyid, studentName, fyidName,
        body.class || existing.class || "", body.category || existing.category || "Boarder",
        body.promo || existing.promo || "Original price", transferDateVal, finalStatus, detectedGender,
        nfcTagId, body.parentsName || "", body.phoneNo || "", body.address || "",
        userSession?.name || "Admin", newUniqueId
      ).run();

      return {
        success: true,
        cloned: true,
        studentId,
        fyid,
        uniqueId: newUniqueId,
        message: `မူလ (${oldCleanFy}) စာရင်းကို မူလအတိုင်း ထိန်းသိမ်းထားပြီး၊ (${cleanFy}) ပညာသင်နှစ်အတွက် (${fyid}) အဖြစ် အလိုအလျောက် စာရင်းပွားပေးပြီးပါပြီ။`
      };
    }

    await db.prepare(`
      UPDATE student SET
        stu_status = ?, date = ?, fy = ?, student_id = ?, fyid = ?, name = ?, fyid_name = ?,
        class = ?, category = ?, promo = ?, transfer_date = ?, status = ?, gender = ?,
        nfc_tag_id = ?, parents_name = ?, phone_no = ?, address = ?
      WHERE uniqueid = ?
    `).bind(
      body.stuStatus || existing.stu_status || "New Student", entryDate, cleanFy, studentId, fyid, studentName, fyidName,
      body.class || "", body.category || "", body.promo || "", transferDateVal,
      finalStatus, detectedGender, nfcTagId, body.parentsName || "", body.phoneNo || "",
      body.address || "", uniqueid
    ).run();

    return {
      success: true,
      message: "ကျောင်းသား မှတ်တမ်း အောင်မြင်စွာ ပြင်ဆင်ပြီးပါပြီ။"
    };
  } catch (err: any) {
    console.error("Error in updateStudentEntry:", err);
    return { success: false, message: "ကျောင်းသား မှတ်တမ်း ပြင်ဆင်ရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}

export async function deleteStudentEntry(db: any, userSession: any, body: any) {
  try {
    const uniqueid = body.uniqueId || body.uniqueid;
    if (!uniqueid) return { success: false, message: "Unique ID မပါဝင်ပါ။" };

    const existing = await db.prepare("SELECT id, date, created_at FROM student WHERE uniqueid = ?").bind(uniqueid).first();
    if (!existing) return { success: false, message: "ဖျက်သိမ်းမည့် ကျောင်းသားမှတ်တမ်း ရှာမတွေ့ပါ။" };

    const recordDate = existing.created_at ? String(existing.created_at).slice(0, 10) : existing.date;
    const policy = verifyRecordMutationPolicy(userSession, recordDate, true);
    if (!policy.allowed) return { success: false, message: policy.message };

    await db.prepare("DELETE FROM student WHERE uniqueid = ?").bind(uniqueid).run();

    return {
      success: true,
      message: "ကျောင်းသား မှတ်တမ်း အောင်မြင်စွာ ဖျက်သိမ်းပြီးပါပြီ။"
    };
  } catch (err: any) {
    console.error("Error in deleteStudentEntry:", err);
    return { success: false, message: "ကျောင်းသား မှတ်တမ်း ဖျက်သိမ်းရာတွင် အမှားအယွင်း ဖြစ်ပေါ်ပါသည်: " + err.message };
  }
}
