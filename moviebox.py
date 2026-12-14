"""Resolve a single operator-approved Movie Box subject, never the first hit."""
import asyncio
import json
import sys

from movie_box.v1.core import Search, Session
from movie_box.v1.download import DownloadableMovieFilesDetail, DownloadableTVSeriesFilesDetail


async def resolve():
    title, subject, season, episode = sys.argv[1:]
    session = Session()
    results = await Search(session, query=title).get_content_model()
    item = next(x for x in results.items if str(x.subjectId) == subject)
    if episode:
        details = await DownloadableTVSeriesFilesDetail(session, item).get_content_model(
            int(season), int(episode)
        )
    else:
        details = await DownloadableMovieFilesDetail(session, item).get_content_model()
    if details.limited or not details.hasResource:
        return []
    return [{"id": str(x.id), "url": str(x.url), "bytes": x.size,
             "height": x.resolution} for x in details.downloads]


if __name__ == "__main__":
    print(json.dumps(asyncio.run(resolve())))
