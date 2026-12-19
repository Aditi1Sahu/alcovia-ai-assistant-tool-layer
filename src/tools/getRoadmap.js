"use strict";

const { notFound } = require("../utils/errors");
const { resolveAuthorizedStudent } = require("../utils/permissions");

function getRoadmap({ store, caller, args }) {
  const student = resolveAuthorizedStudent(store, caller, args.student_id);

  const roadmap = store
    .readRoadmaps()
    .find((item) => item.student_id === student.student_id);

  if (!roadmap) {
    throw notFound(`No roadmap found for student ${student.student_id}.`);
  }

  return {
    student_id: roadmap.student_id,
    updated_at: roadmap.updated_at,
    goals: roadmap.goals,
  };
}

module.exports = getRoadmap;
