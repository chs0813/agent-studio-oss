from __future__ import annotations
import time
import uuid

SCHEDULE_STATUSES = {"idea", "draft", "scheduled", "published"}
SCHEDULE_KINDS = {"content", "event"}
IDEA_STATUSES = {"pending", "doing", "done"}


def operations(read_schedule, write_schedule, read_ideas, write_ideas):
    _read_schedule, _write_schedule = read_schedule, write_schedule
    _read_ideas, _write_ideas = read_ideas, write_ideas
    class HTTPException(ValueError):
        def __init__(self, status, detail):
            super().__init__(detail)
    async def api_schedule_list():
        return _read_schedule()

    async def api_schedule_create(req: ScheduleItem):
        items = _read_schedule()
        kind = req.kind if req.kind in SCHEDULE_KINDS else "content"
        st = req.status if req.status in SCHEDULE_STATUSES else "idea"
        item = {
            "id": uuid.uuid4().hex[:12],
            "title": req.title.strip() or ("未命名活动" if kind == "event" else "未命名"),
            "date": req.date,
            "platform": req.platform,
            "time": req.time,
            "status": st,
            "note": req.note,
            "kind": kind,
            "url": req.url,
            "source": req.source if req.source in {"manual", "publish-page", "chat", "scheduler"} else "manual",
            "event_type": req.event_type,
            "end_date": req.end_date,
        }
        items.append(item)
        _write_schedule(items)
        return item

    async def api_schedule_update(sid: str, req: ScheduleItem):
        items = _read_schedule()
        for it in items:
            if it.get("id") == sid:
                kind = req.kind if req.kind in SCHEDULE_KINDS else it.get("kind", "content")
                it.update({
                    "title": req.title.strip() or it.get("title", "未命名"),
                    "date": req.date,
                    "platform": req.platform,
                    "time": req.time,
                    "status": req.status if req.status in SCHEDULE_STATUSES else it.get("status", "idea"),
                    "note": req.note,
                    "kind": kind,
                    "url": req.url,
                    "event_type": req.event_type,
                    "end_date": req.end_date,
                })
                _write_schedule(items)
                return it
        raise HTTPException(404, "排期不存在")

    async def api_schedule_delete(sid: str):
        items = _read_schedule()
        new = [it for it in items if it.get("id") != sid]
        if len(new) == len(items):
            raise HTTPException(404, "排期不存在")
        _write_schedule(new)
        return {"ok": True, "deleted": sid}

    async def api_ideas_list():
        return _read_ideas()

    async def api_ideas_create(req: IdeaItem):
        items = _read_ideas()
        st = req.status if req.status in IDEA_STATUSES else "pending"
        item = {
            "id": uuid.uuid4().hex[:12],
            "title": req.title.strip() or "未命名选题",
            "note": req.note,
            "source": req.source,
            "status": st,
            "created": int(time.time()),
        }
        items.insert(0, item)
        _write_ideas(items)
        return item

    async def api_ideas_update(iid: str, req: IdeaItem):
        items = _read_ideas()
        for it in items:
            if it.get("id") == iid:
                it.update({
                    "title": req.title.strip() or it.get("title", "未命名选题"),
                    "note": req.note,
                    "source": req.source,
                    "status": req.status if req.status in IDEA_STATUSES else it.get("status", "pending"),
                })
                _write_ideas(items)
                return it
        raise HTTPException(404, "选题不存在")

    async def api_ideas_delete(iid: str):
        items = _read_ideas()
        new = [it for it in items if it.get("id") != iid]
        if len(new) == len(items):
            raise HTTPException(404, "选题不存在")
        _write_ideas(new)
        return {"ok": True, "deleted": iid}
    return {
        "schedule.list": api_schedule_list,
        "schedule.create": api_schedule_create,
        "schedule.update": api_schedule_update,
        "schedule.delete": api_schedule_delete,
        "ideas.list": api_ideas_list,
        "ideas.create": api_ideas_create,
        "ideas.update": api_ideas_update,
        "ideas.delete": api_ideas_delete,
    }
