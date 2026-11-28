const { QueryTypes } = require("sequelize");
const sequelize = require("../config/db");
const Attendance = require("../models/Attendance");

const EXPECTED_DATABASE = "school_mgmt";
const INDEX_NAME = "attendance_student_school_date_unique";
const INDEX_FIELDS = ["student_id", "school_id", "date"];
const TABLE_NAME = Attendance.getTableName();

const getQueryInterface = () => sequelize.getQueryInterface();

const verifyDatabase = async () => {
  if (sequelize.config.database !== EXPECTED_DATABASE) {
    throw new Error("Configured database is not the approved migration target");
  }

  const rows = await sequelize.query("SELECT DATABASE() AS current_database", {
    type: QueryTypes.SELECT,
  });

  if (rows[0]?.current_database !== EXPECTED_DATABASE) {
    throw new Error("Connected database is not the approved migration target");
  }
};

const findTargetIndex = async () => {
  const indexes = await getQueryInterface().showIndex(TABLE_NAME);
  return indexes.find((index) => index.name === INDEX_NAME) || null;
};

const assertExpectedIndex = (index) => {
  const fields = (index.fields || []).map((field) =>
    typeof field === "string" ? field : field.attribute || field.name
  );
  if (index.unique !== true || fields.length !== INDEX_FIELDS.length
    || fields.some((field, position) => field !== INDEX_FIELDS[position])) {
    throw new Error("Named index exists with a different definition; refusing to alter it");
  }
};

const getPreflightCounts = async () => {
  const queryInterface = getQueryInterface();
  const table = queryInterface.queryGenerator.quoteTable(TABLE_NAME);

  const duplicateRows = await sequelize.query(
    `SELECT COUNT(*) AS duplicate_groups,
            COALESCE(SUM(group_records), 0) AS duplicate_records
     FROM (
       SELECT COUNT(*) AS group_records
       FROM ${table}
       GROUP BY student_id, school_id, date
       HAVING COUNT(*) > 1
     ) AS duplicate_sets`,
    { type: QueryTypes.SELECT }
  );
  const nullRows = await sequelize.query(
    `SELECT
       COALESCE(SUM(student_id IS NULL), 0) AS student_id_nulls,
       COALESCE(SUM(school_id IS NULL), 0) AS school_id_nulls,
       COALESCE(SUM(date IS NULL), 0) AS date_nulls
     FROM ${table}`,
    { type: QueryTypes.SELECT }
  );

  return {
    duplicateGroups: Number(duplicateRows[0].duplicate_groups),
    duplicateRecords: Number(duplicateRows[0].duplicate_records),
    nullValues:
      Number(nullRows[0].student_id_nulls)
      + Number(nullRows[0].school_id_nulls)
      + Number(nullRows[0].date_nulls),
  };
};

const up = async () => {
  await verifyDatabase();

  if (await findTargetIndex()) {
    throw new Error("Target index already exists; refusing to add it again");
  }

  const counts = await getPreflightCounts();
  if (counts.duplicateGroups > 0 || counts.nullValues > 0) {
    throw new Error(
      `Preflight refused migration: duplicate groups=${counts.duplicateGroups}, `
      + `records in duplicate groups=${counts.duplicateRecords}, NULL values=${counts.nullValues}`
    );
  }

  await getQueryInterface().addIndex(TABLE_NAME, INDEX_FIELDS, {
    name: INDEX_NAME,
    unique: true,
  });

  const createdIndex = await findTargetIndex();
  if (!createdIndex) {
    throw new Error("Index verification failed after creation");
  }
  assertExpectedIndex(createdIndex);
};

const down = async () => {
  await verifyDatabase();

  const existingIndex = await findTargetIndex();
  if (!existingIndex) return;
  assertExpectedIndex(existingIndex);

  await getQueryInterface().removeIndex(TABLE_NAME, INDEX_NAME);
  if (await findTargetIndex()) {
    throw new Error("Index verification failed after removal");
  }
};

const run = async (direction) => {
  try {
    if (direction === "up") {
      await up();
      console.log("Attendance unique-index migration completed and verified.");
    } else if (direction === "down") {
      await down();
      console.log("Attendance unique-index rollback completed and verified.");
    } else {
      throw new Error("Specify exactly one direction: up or down");
    }
  } finally {
    await sequelize.close();
  }
};

if (require.main === module) {
  run(process.argv[2]).catch(() => {
    console.error("Attendance unique-index migration failed; no database error details were emitted.");
    process.exitCode = 1;
  });
}

module.exports = { up, down };
