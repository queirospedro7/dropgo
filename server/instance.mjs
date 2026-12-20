import https from "node:https";
// Local certificates share a subject, so validate each trust anchor separately.
export async function verifyInstance(local, saved, page) {
  let response;
  for (const { cert } of saved.values()) {
    try {
      response = await new Promise((resolve, reject) => {
        const req = https.get(
          "https://" + local + "/",
          {
            ca: cert,
            agent: false,
            timeout: 3000,
          },
          resolve,
        );
        req
          .on("error", reject)
          .on("timeout", () => req.destroy(Error("No response")));
      });
      break;
    } catch (e) {
      if (e.code !== "DEPTH_ZERO_SELF_SIGNED_CERT") throw e;
    }
  }
  if (!response) throw Error("Unknown certificate");
  const pin = response.socket.getPeerCertificate().fingerprint256;
  const profile = saved.get(pin);

  if (!profile || response.statusCode !== 200) throw Error();
  let offset = 0;
  for await (const data of response) {
    if (!data.equals(page.subarray(offset, offset + data.length)))
      throw Error();
    offset += data.length;
  }
  if (offset !== page.length) throw Error();
  return { profile, pin };
}
