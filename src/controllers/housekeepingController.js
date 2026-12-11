const { z } = require('zod');
const HousekeepingTask = require('../models/HousekeepingTask');
const TaskPhoto = require('../models/TaskPhoto');
const Room = require('../models/Room');
const ApiError = require('../utils/ApiError');
const { uploadBufferToCloudinary } = require('../config/cloudinary');
const { createNotification } = require('../services/notificationService');
const { logAudit } = require('../services/auditService');

const REQUIRED_PHOTO_TYPES = TaskPhoto.PHOTO_TYPES; // ['washroom', 'bed', 'top_to_bottom', 'dustbin', 'curtain']

const rejectTaskSchema = z.object({
  reason: z.string().trim().min(5, 'A rejection reason (at least 5 characters) is required'),
});

async function attachCurrentPhotos(tasks) {
  const taskIds = tasks.map((t) => t._id);
  const allPhotos = await TaskPhoto.find({ taskId: { $in: taskIds } })
    .populate('uploadedBy', 'name employeeCode')
    .sort({ createdAt: 1 });

  return tasks.map((task) => {
    const obj = task.toObject ? task.toObject() : task;
    const currentCyclePhotos = allPhotos.filter(
      (p) =>
        p.taskId.toString() === obj._id.toString() &&
        p.submissionCycle === obj.submissionCycle
    );
    const allHistoryPhotos = allPhotos.filter(
      (p) => p.taskId.toString() === obj._id.toString()
    );
    return {
      ...obj,
      photos: currentCyclePhotos,
      allHistoryPhotos,
      uploadedCount: currentCyclePhotos.length,
      requiredCount: REQUIRED_PHOTO_TYPES.length,
    };
  });
}

async function listTasks(req, res, next) {
  try {
    const { status } = req.query;
    const filter = {};
    if (status) filter.status = status;

    // Housekeepers see unassigned pending tasks, tasks assigned to them, or tasks they accepted
    if (req.user.role === 'housekeeping') {
      filter.$or = [
        { assignedTo: null, acceptedBy: null, status: 'pending' },
        { assignedTo: req.user._id },
        { acceptedBy: req.user._id },
      ];
    }

    const tasks = await HousekeepingTask.find(filter)
      .populate('roomId', 'roomNumber floor type status')
      .populate('assignedTo acceptedBy reviewedBy', 'name employeeCode')
      .sort({ updatedAt: -1 });

    const enriched = await attachCurrentPhotos(tasks);
    res.json({ success: true, data: enriched });
  } catch (err) {
    next(err);
  }
}

async function getTaskById(req, res, next) {
  try {
    const task = await HousekeepingTask.findById(req.params.id)
      .populate('roomId', 'roomNumber floor type status')
      .populate('assignedTo acceptedBy reviewedBy', 'name employeeCode');

    if (!task) {
      throw new ApiError(404, 'Housekeeping task not found');
    }

    const [enriched] = await attachCurrentPhotos([task]);
    res.json({ success: true, data: enriched });
  } catch (err) {
    next(err);
  }
}

async function startTask(req, res, next) {
  try {
    const task = await HousekeepingTask.findById(req.params.id).populate('roomId');
    if (!task) throw new ApiError(404, 'Task not found');

    if (!['pending', 'rejected'].includes(task.status)) {
      throw new ApiError(400, `Task cannot be started from status "${task.status}"`);
    }

    // If rejected earlier, increment submissionCycle so old photos stay immutable in permanent history
    if (task.status === 'rejected') {
      task.submissionCycle += 1;
      task.rejectionReason = '';
    }

    task.status = 'in_progress';
    task.acceptedBy = req.user._id;
    if (!task.assignedTo) task.assignedTo = req.user._id;
    task.startedAt = task.startedAt || new Date();
    await task.save();

    const [enriched] = await attachCurrentPhotos([task]);
    res.json({ success: true, data: enriched });
  } catch (err) {
    next(err);
  }
}

async function uploadTaskPhoto(req, res, next) {
  try {
    const { id } = req.params;
    const { photoType } = req.body;

    if (!REQUIRED_PHOTO_TYPES.includes(photoType)) {
      throw new ApiError(
        400,
        `Invalid photoType. Must be one of: ${REQUIRED_PHOTO_TYPES.join(', ')}`
      );
    }
    if (!req.file) {
      throw new ApiError(400, 'Image file is required');
    }

    const task = await HousekeepingTask.findById(id).populate('roomId');
    if (!task) throw new ApiError(404, 'Task not found');

    if (task.status === 'submitted' || task.status === 'approved') {
      throw new ApiError(
        400,
        'Photos cannot be edited after submission. Wait for manager review.'
      );
    }

    // Auto-start if housekeeper uploads directly from pending/rejected
    if (task.status === 'pending') {
      task.status = 'in_progress';
      task.acceptedBy = req.user._id;
      task.assignedTo = task.assignedTo || req.user._id;
      task.startedAt = new Date();
      await task.save();
    } else if (task.status === 'rejected') {
      task.status = 'in_progress';
      task.submissionCycle += 1;
      task.acceptedBy = req.user._id;
      await task.save();
    }

    const publicId = `room_${task.roomId.roomNumber}_task_${task._id}_c${task.submissionCycle}_${photoType}`;
    const uploaded = await uploadBufferToCloudinary(req.file.buffer, {
      folder: 'hotel-raj-residency/housekeeping',
      publicId,
    });

    const photo = await TaskPhoto.findOneAndUpdate(
      {
        taskId: task._id,
        submissionCycle: task.submissionCycle,
        photoType,
      },
      {
        taskId: task._id,
        roomId: task.roomId._id,
        uploadedBy: req.user._id,
        photoType,
        submissionCycle: task.submissionCycle,
        url: uploaded.secure_url,
        publicId: uploaded.public_id,
        bytes: uploaded.bytes || req.file.size,
        width: uploaded.width || 0,
        height: uploaded.height || 0,
        capturedAt: new Date(),
      },
      { new: true, upsert: true }
    );

    const cyclePhotos = await TaskPhoto.find({
      taskId: task._id,
      submissionCycle: task.submissionCycle,
    });

    res.status(201).json({
      success: true,
      data: {
        photo,
        uploadedCount: cyclePhotos.length,
        requiredCount: REQUIRED_PHOTO_TYPES.length,
        photos: cyclePhotos,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function submitTask(req, res, next) {
  try {
    const task = await HousekeepingTask.findById(req.params.id).populate('roomId');
    if (!task) throw new ApiError(404, 'Task not found');

    if (task.status !== 'in_progress') {
      throw new ApiError(400, 'Only an in-progress task can be submitted');
    }

    const photos = await TaskPhoto.find({
      taskId: task._id,
      submissionCycle: task.submissionCycle,
    });
    const uploadedTypes = new Set(photos.map((p) => p.photoType));
    const missing = REQUIRED_PHOTO_TYPES.filter((t) => !uploadedTypes.has(t));

    if (missing.length > 0) {
      throw new ApiError(
        400,
        `All 5 verification photos are required before submitting. Missing: ${missing.join(', ')}`
      );
    }

    task.status = 'submitted';
    task.submittedAt = new Date();
    await task.save();

    await Room.findByIdAndUpdate(task.roomId._id, { status: 'ready' });

    await logAudit({
      actor: req.user,
      action: 'HOUSEKEEPING_SUBMITTED',
      entityType: 'HousekeepingTask',
      entityId: task._id,
      summary: `${req.user.name} submitted 5 cleaning photos for Room ${task.roomId.roomNumber} -> Room Ready for review`,
      ipAddress: req.ip,
    });

    await createNotification({
      targetRole: 'manager',
      type: 'photos_submitted',
      title: `Room ${task.roomId.roomNumber} ready for photo review`,
      message: `${req.user.name} uploaded all 5 cleaning photos for Room ${task.roomId.roomNumber}.`,
      entityType: 'HousekeepingTask',
      entityId: task._id,
    });

    const [enriched] = await attachCurrentPhotos([task]);
    res.json({ success: true, data: enriched });
  } catch (err) {
    next(err);
  }
}

async function approveTask(req, res, next) {
  try {
    const task = await HousekeepingTask.findById(req.params.id).populate('roomId');
    if (!task) throw new ApiError(404, 'Task not found');

    if (task.status !== 'submitted') {
      throw new ApiError(400, 'Only submitted tasks awaiting review can be approved');
    }

    task.status = 'approved';
    task.reviewedBy = req.user._id;
    task.reviewedAt = new Date();
    task.rejectionReason = '';
    await task.save();

    await Room.findByIdAndUpdate(task.roomId._id, {
      status: 'available',
      currentTaskId: null,
    });

    await logAudit({
      actor: req.user,
      action: 'HOUSEKEEPING_APPROVED',
      entityType: 'HousekeepingTask',
      entityId: task._id,
      summary: `${req.user.name} approved cleaning photos for Room ${task.roomId.roomNumber} -> Room Available`,
      ipAddress: req.ip,
    });

    if (task.acceptedBy) {
      await createNotification({
        recipientId: task.acceptedBy,
        type: 'task_approved',
        title: `Room ${task.roomId.roomNumber} approved`,
        message: `Manager approved your cleaning photos for Room ${task.roomId.roomNumber}.`,
        entityType: 'HousekeepingTask',
        entityId: task._id,
      });
    }

    const [enriched] = await attachCurrentPhotos([task]);
    res.json({ success: true, data: enriched });
  } catch (err) {
    next(err);
  }
}

async function rejectTask(req, res, next) {
  try {
    const task = await HousekeepingTask.findById(req.params.id).populate('roomId');
    if (!task) throw new ApiError(404, 'Task not found');

    if (task.status !== 'submitted') {
      throw new ApiError(400, 'Only submitted tasks awaiting review can be rejected');
    }

    const { reason } = req.body;
    task.status = 'rejected';
    task.rejectionReason = reason;
    task.reviewedBy = req.user._id;
    task.reviewedAt = new Date();
    await task.save();

    await Room.findByIdAndUpdate(task.roomId._id, {
      status: 'cleaning',
      currentTaskId: task._id,
    });

    await logAudit({
      actor: req.user,
      action: 'HOUSEKEEPING_REJECTED',
      entityType: 'HousekeepingTask',
      entityId: task._id,
      summary: `${req.user.name} rejected cleaning photos for Room ${task.roomId.roomNumber}: ${reason}`,
      metadata: { reason },
      ipAddress: req.ip,
    });

    const recipient = task.acceptedBy || task.assignedTo;
    await createNotification({
      recipientId: recipient || null,
      targetRole: recipient ? null : 'housekeeping',
      type: 'task_rejected',
      title: `Room ${task.roomId.roomNumber} cleaning rejected`,
      message: `Reason: ${reason}. Please re-clean and upload 5 updated photos.`,
      entityType: 'HousekeepingTask',
      entityId: task._id,
    });

    const [enriched] = await attachCurrentPhotos([task]);
    res.json({ success: true, data: enriched });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  rejectTaskSchema,
  listTasks,
  getTaskById,
  startTask,
  uploadTaskPhoto,
  submitTask,
  approveTask,
  rejectTask,
};
