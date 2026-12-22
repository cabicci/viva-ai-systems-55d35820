// Check the Edge declaration against the installed SDK without running either.
import type { createClient as installedClient } from "@supabase/supabase-js";
import type { createClient } from "npm:@supabase/supabase-js@2.105.4";

type Expect<T extends true> = T;
type NotAny<T> = 0 extends 1 & T ? false : true;
type Client = ReturnType<typeof createClient>;
type Url = Parameters<typeof createClient>[0];

export type EdgeSdkContract = [
  Expect<NotAny<typeof createClient>>,
  Expect<NotAny<Client>>,
  Expect<typeof createClient extends typeof installedClient ? true : false>,
  Expect<typeof installedClient extends typeof createClient ? true : false>,
  Expect<number extends Url ? false : true>,
];
