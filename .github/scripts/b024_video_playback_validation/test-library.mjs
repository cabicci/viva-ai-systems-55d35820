// Only the disposable browser build imports this fixture. Production keeps its registry.
export const testLibrary = "837393";
export const testVideo = "57d1baa8-cb7b-417b-926b-737f7c8af28b";
export const lessonId = "intro-m1-l5-ai-vs-software";
export const canonicalVideo = "49f45275-18f2-42f8-b9eb-53bcab98098a";

export function testLibraryPlugin(repo, localOrigin) {
  if (localOrigin !== "http://127.0.0.1:54321") throw new Error("Expected disposable Supabase");
  const registry = repo.replaceAll("\\", "/") + "/src/lib/bunny-videos.ts";
  const libraryEntry = 'export const BUNNY_LIBRARY_ID = "670679";';
  const lessonEntry = `"${lessonId}": "${canonicalVideo}"`;
  return {
    name: "b024-disposable-stream-library",
    enforce: "pre",
    transform(source, id) {
      if (id.replaceAll("\\", "/") !== registry) return;
      for (const entry of [libraryEntry, lessonEntry]) {
        if (source.split(entry).length !== 2) throw new Error("Unexpected canonical Stream registry");
      }
      return {
        code: source.replace(libraryEntry, `export const BUNNY_LIBRARY_ID = "${testLibrary}";`)
          .replace(lessonEntry, `"${lessonId}": "${testVideo}"`),
        map: null,
      };
    },
  };
}
