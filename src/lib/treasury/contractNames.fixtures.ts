// Real Koios mainnet responses captured 2026-11-28, trimmed to the fields the
// resolver reads. Hlabs Treasury (stake17x3n2krr...qmvjw) plus one `fund` entry
// of the Intersect Treasury Contracts 1 instance, whose project label must never
// become a contract name.

/** tx_metadata entry of the Hlabs `initialize` transaction: `instance` sits next to `body`. */
export const HLABS_INIT_TX_METADATA = {
  "tx_hash": "a64d3c6fb0c13350b47e410cef224dd1da559f97bd9dd8b3d5ee7230eef7e332",
  "metadata": {
    "1694": {
      "body": {
        "event": "initialize",
        "outputs": {
          "0": {
            "label": "Treasury initialization",
            "identifier": "initialize-ad29afeb"
          }
        }
      },
      "@context": [
        "https://raw.githubusercontent.com/SundaeSwap-finance/treasury-co",
        "ntracts/refs/heads/main/offchain/src/metadata/context.jsonld"
      ],
      "instance": "ad29afeb1b359ee5088d94c4d6d50c4b81b687493c4d603594dca51e",
      "txAuthor": "7f0e0f6fb80bbfada6e78876ebdf151b87d93630fd844cebd4e641de",
      "hashAlgorithm": "blake2b-256"
    }
  }
} as const;

/** datum_info `value` of the Hlabs REGISTRY UTxO: field 0 is the treasury script credential. */
export const HLABS_REGISTRY_DATUM = {
  "fields": [
    {
      "fields": [
        {
          "bytes": "a3355863fb6ba06e154d6e2000c2923a9a17914e70cfeb373c31bef7"
        }
      ],
      "constructor": 1
    },
    {
      "fields": [
        {
          "bytes": "77af235a7174ffd15f33b927e68691bd9e10477dc46722387774efc0"
        }
      ],
      "constructor": 1
    }
  ],
  "constructor": 0
} as const;

/** asset_info of the Hlabs REGISTRY token: the publish label is in the mint metadata. */
export const HLABS_REGISTRY_ASSET = {
  "policy_id": "ad29afeb1b359ee5088d94c4d6d50c4b81b687493c4d603594dca51e",
  "asset_name": "5245474953545259",
  "minting_tx_hash": "9b0bb3c0dba3781fc618996339fe31db8f741ae7a1fcd7ce820c2434f9f8d331",
  "minting_tx_metadata": {
    "1694": {
      "body": {
        "event": "publish",
        "label": "Hlabs Treasury",
        "seedUtxo": {
          "output_index": "1",
          "transaction_id": "556cdaebe5c4930e5461a8b6e375eba99a1591b6ccf93cbf44644465846710c0"
        },
        "expiration": "1901232000000",
        "description": "Hlabs 2026 treasury proposal with 3-member oversight board",
        "permissions": {
          "fund": {
            "label": "Oversight majority",
            "atLeast": {
              "scripts": [
                {
                  "label": "Santiago Carmuega",
                  "signature": {
                    "keyHash": "946a76ec4564f793d643cb13ff900f2ec578bcd521addab275af5ebb"
                  }
                },
                {
                  "label": "Chris Gianelloni",
                  "signature": {
                    "keyHash": "058a5ab0c66647dcce82d7244f80bfea41ba76c7c9ccaf86a41b00fe"
                  }
                },
                {
                  "label": "Lucas Rosa",
                  "signature": {
                    "keyHash": "ccc4a58ebc9aa058cd0dee6f84e4de39e23574a054e405b0ca467a88"
                  }
                }
              ],
              "required": "2"
            }
          },
          "pause": {
            "anyOf": {
              "scripts": [
                {
                  "label": "Santiago Carmuega",
                  "signature": {
                    "keyHash": "946a76ec4564f793d643cb13ff900f2ec578bcd521addab275af5ebb"
                  }
                },
                {
                  "label": "Chris Gianelloni",
                  "signature": {
                    "keyHash": "058a5ab0c66647dcce82d7244f80bfea41ba76c7c9ccaf86a41b00fe"
                  }
                },
                {
                  "label": "Lucas Rosa",
                  "signature": {
                    "keyHash": "ccc4a58ebc9aa058cd0dee6f84e4de39e23574a054e405b0ca467a88"
                  }
                }
              ]
            },
            "label": "Any oversight member"
          },
          "sweep": {
            "allOf": {
              "scripts": [
                {
                  "label": "Hlabs",
                  "signature": {
                    "keyHash": "7f0e0f6fb80bbfada6e78876ebdf151b87d93630fd844cebd4e641de"
                  }
                },
                {
                  "anyOf": {
                    "scripts": [
                      {
                        "label": "Santiago Carmuega",
                        "signature": {
                          "keyHash": "946a76ec4564f793d643cb13ff900f2ec578bcd521addab275af5ebb"
                        }
                      },
                      {
                        "label": "Chris Gianelloni",
                        "signature": {
                          "keyHash": "058a5ab0c66647dcce82d7244f80bfea41ba76c7c9ccaf86a41b00fe"
                        }
                      },
                      {
                        "label": "Lucas Rosa",
                        "signature": {
                          "keyHash": "ccc4a58ebc9aa058cd0dee6f84e4de39e23574a054e405b0ca467a88"
                        }
                      }
                    ]
                  },
                  "label": "Any oversight member"
                }
              ]
            }
          },
          "modify": {
            "allOf": {
              "scripts": [
                {
                  "label": "Hlabs",
                  "signature": {
                    "keyHash": "7f0e0f6fb80bbfada6e78876ebdf151b87d93630fd844cebd4e641de"
                  }
                },
                {
                  "label": "Oversight majority",
                  "atLeast": {
                    "scripts": [
                      {
                        "label": "Santiago Carmuega",
                        "signature": {
                          "keyHash": "946a76ec4564f793d643cb13ff900f2ec578bcd521addab275af5ebb"
                        }
                      },
                      {
                        "label": "Chris Gianelloni",
                        "signature": {
                          "keyHash": "058a5ab0c66647dcce82d7244f80bfea41ba76c7c9ccaf86a41b00fe"
                        }
                      },
                      {
                        "label": "Lucas Rosa",
                        "signature": {
                          "keyHash": "ccc4a58ebc9aa058cd0dee6f84e4de39e23574a054e405b0ca467a88"
                        }
                      }
                    ],
                    "required": "2"
                  }
                }
              ]
            }
          },
          "resume": {
            "label": "Oversight majority",
            "atLeast": {
              "scripts": [
                {
                  "label": "Santiago Carmuega",
                  "signature": {
                    "keyHash": "946a76ec4564f793d643cb13ff900f2ec578bcd521addab275af5ebb"
                  }
                },
                {
                  "label": "Chris Gianelloni",
                  "signature": {
                    "keyHash": "058a5ab0c66647dcce82d7244f80bfea41ba76c7c9ccaf86a41b00fe"
                  }
                },
                {
                  "label": "Lucas Rosa",
                  "signature": {
                    "keyHash": "ccc4a58ebc9aa058cd0dee6f84e4de39e23574a054e405b0ca467a88"
                  }
                }
              ],
              "required": "2"
            }
          },
          "disburse": {
            "allOf": {
              "scripts": [
                {
                  "label": "Hlabs",
                  "signature": {
                    "keyHash": "7f0e0f6fb80bbfada6e78876ebdf151b87d93630fd844cebd4e641de"
                  }
                },
                {
                  "anyOf": {
                    "scripts": [
                      {
                        "label": "Santiago Carmuega",
                        "signature": {
                          "keyHash": "946a76ec4564f793d643cb13ff900f2ec578bcd521addab275af5ebb"
                        }
                      },
                      {
                        "label": "Chris Gianelloni",
                        "signature": {
                          "keyHash": "058a5ab0c66647dcce82d7244f80bfea41ba76c7c9ccaf86a41b00fe"
                        }
                      },
                      {
                        "label": "Lucas Rosa",
                        "signature": {
                          "keyHash": "ccc4a58ebc9aa058cd0dee6f84e4de39e23574a054e405b0ca467a88"
                        }
                      }
                    ]
                  },
                  "label": "Any oversight member"
                }
              ]
            }
          },
          "reorganize": {
            "label": "Hlabs",
            "signature": {
              "keyHash": "7f0e0f6fb80bbfada6e78876ebdf151b87d93630fd844cebd4e641de"
            }
          }
        },
        "payoutUpperbound": "1906502400000",
        "vendorExpiration": "1909353600000"
      },
      "@context": [
        "https://raw.githubusercontent.com/SundaeSwap-finance/treasury-co",
        "ntracts/refs/heads/main/offchain/src/metadata/context.jsonld"
      ],
      "instance": "ad29afeb1b359ee5088d94c4d6d50c4b81b687493c4d603594dca51e",
      "txAuthor": "7f0e0f6fb80bbfada6e78876ebdf151b87d93630fd844cebd4e641de",
      "hashAlgorithm": "blake2b-256"
    }
  }
} as const;

/** tx_metadata entry of an Intersect Treasury Contracts 1 `fund` transaction (trimmed). */
export const INTERSECT1_FUND_TX_METADATA = {
  "tx_hash": "24f6bbc680465b540f68f8c5670ea561fecf44bd9ee5d2b7342708a43935693d",
  "metadata": {
    "1694": {
      "body": {
        "event": "fund",
        "label": "OSC - Project Support Services, Accelerator Program",
        "identifier": "EC-0013(3,9)-25"
      },
      "instance": "9e65e4ed7d6fd86fc4827d2b45da6d2c601fb920e8bfd794b8ecc619"
    }
  }
} as const;

/** Script hash of the Hlabs treasury (stake credential of the recipient). */
export const HLABS_SCRIPT_HASH = 'a3355863fb6ba06e154d6e2000c2923a9a17914e70cfeb373c31bef7';
export const HLABS_INSTANCE = 'ad29afeb1b359ee5088d94c4d6d50c4b81b687493c4d603594dca51e';
export const INTERSECT1_INSTANCE = '9e65e4ed7d6fd86fc4827d2b45da6d2c601fb920e8bfd794b8ecc619';
