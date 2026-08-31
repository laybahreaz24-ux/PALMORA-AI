```javascript
export const config = {
  api: {
    bodyParser: false
  }
};


function boundaryFrom(contentType){

  const match=
    contentType.match(/boundary="?([^";]+)"?/i);

  return match ? match[1] : null;
}


async function readBody(req){

  const chunks=[];

  for await(const chunk of req){
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}


function extractImage(buffer,contentType){

  const boundary=boundaryFrom(contentType);

  if(!boundary){
    throw new Error("Multipart boundary missing");
  }

  const marker=Buffer.from("--"+boundary);

  let start=0;

  while(true){

    const a=buffer.indexOf(marker,start);

    if(a===-1)break;

    const b=buffer.indexOf(marker,a+marker.length);

    if(b===-1)break;

    const part=
      buffer.subarray(
        a+marker.length,
        b
      );

    const headerEnd=
      part.indexOf(
        Buffer.from("\r\n\r\n")
      );

    if(headerEnd!==-1){

      const headers=
        part.subarray(
          0,
          headerEnd
        ).toString("utf8");

      if(
        headers.includes('name="image"') &&
        headers.includes("filename=")
      ){

        return part.subarray(
          headerEnd+4
        );
      }
    }

    start=b;
  }

  throw new Error("Image not found");
}


function cleanJson(text){

  text=text.trim();

  if(text.startsWith("```")){
    text=text
      .replace(/^```json/i,"")
      .replace(/^```/,"")
      .replace(/```$/,"")
      .trim();
  }

  return JSON.parse(text);
}


export default async function handler(req,res){

 if(req.method!=="POST"){

  return res.status(405).json({
   error:"Method not allowed"
  });
 }


 try{

  const key=
    process.env.OPENAI_API_KEY;

  if(!key){

   return res.status(500).json({
    error:"OPENAI_API_KEY is missing."
   });
  }


  const contentType=
    req.headers["content-type"]||"";


  if(!contentType.includes("multipart/form-data")){

   return res.status(400).json({
    error:"Expected multipart/form-data."
   });
  }


  const body=await readBody(req);


  if(body.length>8*1024*1024){

   return res.status(413).json({
    error:"Image is too large."
   });
  }


  const imageBuffer=
    extractImage(
      body,
      contentType
    );


  const base64=
    imageBuffer.toString("base64");


  const imageUrl=
    "data:image/jpeg;base64,"+
    base64;


  const instructions=`

You are the palm-vision component of a traditional
palmistry self-reflection application.

IMPORTANT RULES:

1. Palmistry is a traditional/divination practice.
   Do not present it as scientifically proven future prediction.

2. First perform VISUAL OBSERVATION.
   Only report features that are sufficiently visible
   in the uploaded photograph.

3. Never invent a palm line because the user expects it.

4. If a line is unclear, absent from the visible image,
   heavily obscured, cropped, blurred or impossible to
   distinguish, do NOT confirm it.

5. Separate:
   A) what is visually observed
   B) traditional palmistry interpretation

6. Do not diagnose medical conditions.

7. Do not claim exact future dates, guaranteed marriage,
   guaranteed wealth, lifespan or medical outcomes.

8. Minor lines should only be included when clearly visible.

9. Confidence must represent visual confidence, not confidence
   that the traditional interpretation is true.

Look for clearly visible features such as:

- Life Line
- Head Line
- Heart Line
- Fate Line
- Sun/Apollo Line
- Mercury Line
- Relationship/Union markings
- branches
- breaks
- islands
- intersections
- major mounts
- notable minor markings
- general palm/hand shape

For every confirmed feature provide:
- name
- confidence 0 to 1
- precise visual observation
- traditional interpretation in English
- traditional interpretation in Urdu

Return ONLY JSON.

Schema:

{
  "message_en": "...",
  "message_ur": "...",
  "findings": [
    {
      "name": "...",
      "name_en": "...",
      "name_ur": "...",
      "confidence": 0.0,
      "observation_en": "...",
      "observation_ur": "...",
      "interpretation_en": "...",
      "interpretation_ur": "..."
    }
  ]
}

If the image is not clear enough, findings must be [].

`;


  /*
    Current Responses API pattern:
    input_text + input_image.
  */

  const apiResponse=
    await fetch(
      "https://api.openai.com/v1/responses",
      {
       method:"POST",

       headers:{
        "Content-Type":"application/json",
        "Authorization":
          "Bearer "+key
       },

       body:JSON.stringify({

        model:"gpt-5.6-luna",

        input:[

         {
          role:"system",
          content:[
           {
            type:"input_text",
            text:instructions
           }
          ]
         },

         {
          role:"user",
          content:[

           {
            type:"input_text",
            text:
             "Analyze this palm photograph according to the instructions."
           },

           {
            type:"input_image",
            image_url:imageUrl,
            detail:"high"
           }

          ]
         }

        ]

       })
      }
    );


  if(!apiResponse.ok){

   const error=
     await apiResponse.text();

   console.error(error);

   return res.status(502).json({
    error:"OpenAI Vision request failed."
   });
  }


  const result=
    await apiResponse.json();


  const text=
    result.output_text;


  if(!text){

   return res.status(502).json({
    error:"No vision output returned."
   });
  }


  const parsed=
    cleanJson(text);


  if(!Array.isArray(parsed.findings)){
    parsed.findings=[];
  }


  parsed.findings=
    parsed.findings
    .filter(x=>x && typeof x==="object")
    .map(x=>({

      name:
       String(x.name||"Palm Feature"),

      name_en:
       String(
        x.name_en||
        x.name||
        "Palm Feature"
       ),

      name_ur:
       String(
        x.name_ur||
        "ہاتھ کی علامت"
       ),

      confidence:
       Math.max(
        0,
        Math.min(
         1,
         Number(x.confidence)||0
        )
       ),

      observation_en:
       String(
        x.observation_en||""
       ),

      observation_ur:
       String(
        x.observation_ur||""
       ),

      interpretation_en:
       String(
        x.interpretation_en||""
       ),

      interpretation_ur:
       String(
        x.interpretation_ur||""
       )

    }))
    .filter(
      x=>x.confidence>=0.55
    );


  return res.status(200).json({

    message_en:
      parsed.message_en||
      "The visible palm features were reviewed.",

    message_ur:
      parsed.message_ur||
      "ہاتھ میں نظر آنے والے واضح features کا جائزہ لیا گیا۔",

    findings:
      parsed.findings

  });


 }catch(error){

  console.error(error);

  return res.status(500).json({
   error:"Palm analysis failed."
  });
 }

}
```
